import { paymentInstructions, paymentLabel } from '@repo/shared/app';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { Job, Queue } from 'bullmq';
import type Redis from 'ioredis';
import { type DataSource, IsNull, LessThan, Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import {
  AppOrderEntity,
  AppOrderLineEntity,
  ProjectEntity,
  UserEntity,
} from '../../database/entities';
import { PhoneAlertsService } from '../../alerts/phone-alerts.service';
import type { MailTransport } from '../../mail/mail-transport';
import { MAIL_TRANSPORT } from '../../mail/mail.tokens';
import { ceilingAlertTemplate } from '../../mail/templates/allowance-emails';
import {
  money,
  orderCancelledTemplate,
  orderConfirmTemplate,
  type OrderEmailInput,
  orderReadyTemplate,
  orderReceivedTemplate,
} from '../../mail/templates/store-emails';
import { NotificationsService } from '../../notifications/notifications.service';
import { captureException } from '../../observability/sentry';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { PAYMENT_CANCEL_REASONS } from '../payments/payment-jobs';
import { AppDbService } from '../app-db.service';
import { DataRefreshScheduler } from '../data-refresh.scheduler';
import { logAppEmail } from '../usage/app-email-log';
import {
  type OrderJob,
  orderPath,
  type OrderStatusJob,
  orderToken,
  parseStoreSettings,
  type StockChangedJob,
  STORE_JOBS,
} from './store-core';

/** STORE-RETURN-PLAN SR0.3: what `StorePublicService` enqueues when an account hits its orders ceiling. */
interface OrdersCeilingJob {
  projectId: string;
  count: number;
  ceiling: number;
}

/** System cancel reasons; anything else is the owner's message to the buyer. */
const SYSTEM_REASONS = new Set(['expired', 'sold_out', ...PAYMENT_CANCEL_REASONS]);

interface LoadedOrder {
  order: AppOrderEntity;
  lines: AppOrderLineEntity[];
  project: Pick<
    ProjectEntity,
    'id' | 'name' | 'userId' | 'storeSettings' | 'slug' | 'customDomain'
  >;
  ownerEmail: string | null;
}

/**
 * DYNAMIC-SITES-PLAN DY3.5–3.7: the store's background work (queue `store`, worker only). Buyer emails in the business's
 * name from the store sending address; the owner's alert through the lead channels (bell, email, push, SMS); the page
 * refresh after orders change stock (the `apps` process can't touch `projects`); and closing unconfirmed orders.
 */
@Processor(QUEUE_NAMES.store)
export class StoreProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(StoreProcessor.name);

  constructor(
    private readonly db: AppDbService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectQueue(QUEUE_NAMES.store) private readonly queue: Queue,
    private readonly refresh: DataRefreshScheduler,
    private readonly notifications: NotificationsService,
    private readonly alerts: PhoneAlertsService,
    private readonly config: AppConfigService,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      STORE_JOBS.expireUnconfirmed,
      { every: 60 * 60_000 },
      { name: STORE_JOBS.expireUnconfirmed },
    );
  }

  async process(job: Job): Promise<void> {
    try {
      switch (job.name) {
        case STORE_JOBS.orderPlaced:
          await this.orderPlaced(job.data as OrderJob);
          return;
        case STORE_JOBS.confirmResend:
          await this.confirmResend(job.data as OrderJob);
          return;
        case STORE_JOBS.orderConfirmed:
          await this.orderConfirmed(job.data as OrderJob);
          return;
        case STORE_JOBS.orderStatus:
          await this.orderStatus(job.data as OrderStatusJob);
          return;
        case STORE_JOBS.stockChanged:
          await this.refresh.changed((job.data as StockChangedJob).projectId);
          return;
        case STORE_JOBS.expireUnconfirmed:
          await this.expireUnconfirmed();
          return;
        case STORE_JOBS.ordersCeiling:
          await this.ordersCeiling(job.data as OrdersCeilingJob);
          return;
        default:
          return;
      }
    } catch (error) {
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        captureException(error);
      }
      throw error;
    }
  }

  private async load(projectId: string, orderId: string): Promise<LoadedOrder | null> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        userId: true,
        storeSettings: true,
        slug: true,
        customDomain: true,
      },
    });
    if (!project) {
      return null;
    }
    const found = await this.db.withAppScope(projectId, 'live', async (scope) => {
      const order = await scope.manager
        .getRepository(AppOrderEntity)
        .findOne({ where: { ...scope.where, id: orderId } });
      const lines = order
        ? await scope.manager
            .getRepository(AppOrderLineEntity)
            .find({ where: { ...scope.where, orderId }, order: { position: 'ASC' } })
        : [];
      return order ? { order, lines } : null;
    });
    if (!found) {
      return null;
    }
    const owner = await this.users.findOne({
      where: { id: project.userId },
      select: { id: true, email: true },
    });
    return { ...found, project, ownerEmail: owner?.email ?? null };
  }

  /** Sends at most once per order and kind, whatever the retries. */
  private async once(orderId: string, kind: string): Promise<boolean> {
    const set = await this.redis.set(
      `store-mail:${orderId}:${kind}`,
      '1',
      'EX',
      30 * 24 * 60 * 60,
      'NX',
    );
    return set === 'OK';
  }

  private emailInput(loaded: LoadedOrder, host: string | null): OrderEmailInput {
    const { order, lines, project } = loaded;
    const settings = parseStoreSettings(project.storeSettings);
    const { APP_URL, ROOT_DOMAIN } = this.config.get('core');
    const protocol = new URL(APP_URL).protocol;
    // Card payments' jobs come from the worker without a host: the site's own domain then.
    const siteHost = host || project.customDomain || `${project.slug}.${ROOT_DOMAIN}`;
    const token = orderToken(order.id, this.config.get('store').STORE_LINK_SECRET);
    return {
      businessName: project.name,
      number: order.number,
      currency: order.currency,
      lines: lines.map((line) => ({
        name: line.name,
        optionsLabel: line.optionsLabel,
        quantity: line.quantity,
        lineTotal: line.lineTotal,
      })),
      subtotal: order.subtotal,
      fee: order.shippingFee,
      tax: order.tax,
      taxMode: order.taxMode,
      total: order.total,
      fulfilment: order.fulfilment,
      orderUrl: `${protocol}//${siteHost}${orderPath(order.id, token)}`,
      paymentInstructions:
        order.paymentStatus === 'PAID'
          ? order.paymentMethod === 'STRIPE'
            ? `Paid by card.${order.paymentLivemode === false ? ' (Test mode: no real money moved.)' : ''}`
            : 'Paid.'
          : [
              paymentLabel(order.paymentMethod, settings),
              paymentInstructions(order.paymentMethod, settings, order.number),
            ]
              .filter(Boolean)
              .join(': '),
      pickupAddress: settings.pickup.address,
      emailNote: settings.emailNote,
    };
  }

  private async sendToBuyer(
    loaded: LoadedOrder,
    subject: string,
    rendered: { html: string; text: string },
  ): Promise<void> {
    await this.mail.send({
      to: loaded.order.customerEmail,
      subject,
      fromName: loaded.project.name,
      from: this.config.get('mail').APP_EMAIL_FROM,
      replyTo: loaded.ownerEmail ?? undefined,
      ...rendered,
    });
    // OFFER-PLAN OF3.3: counted toward the owner's monthly app emails. Order emails never pause.
    await logAppEmail(this.db, loaded.project.id, loaded.order.env, 'order');
  }

  private async orderPlaced({ projectId, orderId, host }: OrderJob): Promise<void> {
    const loaded = await this.load(projectId, orderId);
    if (!loaded || loaded.order.status === 'CANCELLED') {
      return;
    }
    if (loaded.order.confirmedAt === null) {
      if (await this.once(orderId, 'confirm')) {
        await this.sendToBuyer(
          loaded,
          `Confirm your order from ${loaded.project.name}`,
          orderConfirmTemplate(this.emailInput(loaded, host)),
        );
      }
      return;
    }
    await this.received(loaded, host);
  }

  /** Rate-limited by the App API (per recipient), so no once-only guard here. */
  private async confirmResend({ projectId, orderId, host }: OrderJob): Promise<void> {
    const loaded = await this.load(projectId, orderId);
    if (loaded && loaded.order.confirmedAt === null && loaded.order.status !== 'CANCELLED') {
      await this.sendToBuyer(
        loaded,
        `Confirm your order from ${loaded.project.name}`,
        orderConfirmTemplate(this.emailInput(loaded, host)),
      );
    }
  }

  private async orderConfirmed({ projectId, orderId, host }: OrderJob): Promise<void> {
    const loaded = await this.load(projectId, orderId);
    if (loaded && loaded.order.confirmedAt !== null && loaded.order.status !== 'CANCELLED') {
      await this.received(loaded, host);
    }
  }

  /** The buyer's "received" email and the owner's alert; each step on its own so one failing doesn't stop the other. */
  private async received(loaded: LoadedOrder, host: string): Promise<void> {
    const { order, project } = loaded;
    if (await this.once(order.id, 'received')) {
      await this.sendToBuyer(
        loaded,
        `Order #${order.number} from ${project.name}`,
        orderReceivedTemplate(this.emailInput(loaded, host)),
      ).catch((error: unknown) =>
        this.logger.warn(`store.received_email_failed order=${order.id}`, String(error)),
      );
    }
    if (await this.once(order.id, 'owner')) {
      const total = money(order.total, order.currency);
      await this.notifications.create(project.userId, project.id, 'NEW_ORDER', {
        orderId: order.id,
        number: order.number,
        name: order.customerName,
        email: order.customerEmail,
        phone: order.customerPhone,
        total,
        fulfilment: order.fulfilment,
        lines: loaded.lines.map(
          (line) =>
            `${line.quantity} × ${line.name}${line.optionsLabel ? ` (${line.optionsLabel})` : ''}`,
        ),
        note: order.note,
      });
      await this.alerts.send(project.userId, {
        title: `New order on ${project.name}`,
        body: `#${order.number} from ${order.customerName}: ${total}${order.paymentStatus === 'PAID' ? ' (paid)' : ''}`,
        url: `/projects/${project.id}/store/orders?order=${order.id}`,
        tag: `order-${order.id}`,
      });
    }
  }

  private async orderStatus({ projectId, orderId, status }: OrderStatusJob): Promise<void> {
    const loaded = await this.load(projectId, orderId);
    if (
      !loaded ||
      loaded.order.status !== status ||
      !(await this.once(orderId, status.toLowerCase()))
    ) {
      return;
    }
    const input = this.emailInput(loaded, null);
    if (status === 'READY') {
      await this.sendToBuyer(
        loaded,
        `Order #${loaded.order.number} from ${loaded.project.name} is ready`,
        orderReadyTemplate(input),
      );
      return;
    }
    const reason = loaded.order.cancelReason;
    await this.sendToBuyer(
      loaded,
      `Order #${loaded.order.number} from ${loaded.project.name} was cancelled`,
      orderCancelledTemplate({
        ...input,
        message: reason && !SYSTEM_REASONS.has(reason) ? reason : null,
      }),
    );
  }

  /** DY3.6: unconfirmed orders past their 24 hours never took stock; they're closed so nothing waits on them. */
  /** SR0.3: our team hears once a month per project (the job id dedupes it) when an account hits its orders ceiling. */
  private async ordersCeiling({ projectId, count, ceiling }: OrdersCeilingJob): Promise<void> {
    const { ADMIN_EMAIL, ADMIN_URL } = this.config.get('admin');
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!ADMIN_EMAIL || !project) {
      return;
    }
    const owner = await this.users.findOne({ where: { id: project.userId } });
    await this.mail.send({
      to: ADMIN_EMAIL,
      ...ceilingAlertTemplate({
        projectName: project.name,
        projectId,
        ownerEmail: owner?.email ?? 'unknown',
        kind: 'orders',
        count,
        ceiling,
        adminUrl: `${ADMIN_URL}/sites/${projectId}`,
      }),
    });
  }

  private async expireUnconfirmed(): Promise<void> {
    // Which sites have any (OrngPages' own login sees across sites); each is then closed on the app role.
    const rows = (await this.dataSource.query(
      `SELECT DISTINCT "projectId" FROM app_orders
        WHERE "confirmedAt" IS NULL AND "confirmExpiresAt" < now() AND status <> 'CANCELLED' LIMIT 500`,
    )) as { projectId: string }[];
    let closed = 0;
    for (const { projectId } of rows) {
      // eslint-disable-next-line no-await-in-loop -- a few sites at a time, each its own transaction
      closed += await this.db.withAppScope(projectId, 'live', async (scope) => {
        const result = await scope.manager.getRepository(AppOrderEntity).update(
          {
            ...scope.where,
            confirmedAt: IsNull(),
            confirmExpiresAt: LessThan(new Date()),
            status: 'NEW',
          },
          { status: 'CANCELLED', cancelReason: 'expired', cancelledAt: new Date() },
        );
        return result.affected ?? 0;
      });
    }
    if (closed > 0) {
      this.logger.log(`store.expired_unconfirmed orders=${closed}`);
    }
  }
}
