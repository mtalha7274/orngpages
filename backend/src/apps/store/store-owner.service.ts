import {
  APP_SETTINGS_PATH,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  enabledFulfilments,
  type Fulfilment,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  ordersCeiling,
  paymentChoices,
  paymentLabel,
  type OrderPaymentMethod,
  type OrderStatus,
  type OrderStatusUpdate,
  type OrdersPage,
  type OwnerOrder,
  type OwnerOrderSummary,
  type StoreOverview,
  type StoreReadinessIssue,
  type StoreSettings,
  type StoreSettingsUpdate,
  storeIncluded,
} from '@repo/shared/app';
import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { Not, IsNull, Repository } from 'typeorm';
import { EntitlementService } from '../../plans/entitlement.service';
import { CodeStoreService } from '../../code/code-store.service';
import { readManifest } from '../../code/tools/site-edits';
import { uuidv7 } from 'uuidv7';
import {
  type AppEnv,
  AppOrderEntity,
  AppOrderLineEntity,
  type ProjectEntity,
  ProjectEntity as ProjectRow,
} from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { PAYMENT_CANCEL_REASONS } from '../payments/payment-jobs';
import { AppDbService } from '../app-db.service';
import { DataRefreshScheduler } from '../data-refresh.scheduler';
import { CardPaymentsService } from '../payments/card-payments.service';
import { csvCell } from '../../common/csv';
import {
  hashOrderToken,
  nextOrderNumber,
  type OrderStatusJob,
  parseStoreSettings,
  returnStock,
  STORE_JOBS,
  storeCollections,
  takeStock,
} from './store-core';

/** What the owner gives for an order recorded by hand. */
export interface ManualOrder {
  productId: string;
  quantity: number;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  paymentMethod: Exclude<OrderPaymentMethod, 'STRIPE'>;
  paid: boolean;
  fulfilment: Fulfilment;
  note?: string;
}

const PAGE_SIZE = 30;
const CSV_LIMIT = 5_000;
/** System cancel reasons; anything else is the owner's message. */
const SYSTEM_REASONS = new Set(['expired', 'sold_out', ...PAYMENT_CANCEL_REASONS]);
/** A policies page: `/policies`, `/returns`, `/shipping-policy`, `/refund-policy`, … */
const POLICY_PATH_RE = /polic|return|refund|shipping/;

type OrderRow = Pick<
  AppOrderEntity,
  | 'id'
  | 'number'
  | 'status'
  | 'paymentStatus'
  | 'customerName'
  | 'total'
  | 'currency'
  | 'fulfilment'
  | 'createdAt'
>;

function summary(order: OrderRow, itemCount: number): OwnerOrderSummary {
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    paymentStatus: order.paymentStatus,
    customerName: order.customerName,
    total: order.total,
    currency: order.currency,
    fulfilment: order.fulfilment,
    itemCount,
    createdAt: order.createdAt.toISOString(),
  };
}

function encodeCursor(order: Pick<AppOrderEntity, 'createdAt' | 'id'>): string {
  return Buffer.from(`${order.createdAt.toISOString()}|${order.id}`).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { createdAt: Date; id: string } | null {
  if (!cursor) {
    return null;
  }
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(at ?? '');
  return id && !Number.isNaN(createdAt.getTime()) ? { createdAt, id } : null;
}

const centsText = (cents: number) => (cents / 100).toFixed(2);

/**
 * DYNAMIC-SITES-PLAN §18.1, DY3.9–3.12: the store on the owner's side (api process). Orders are read and changed on the
 * app role (RLS), only confirmed ones are shown; settings live on the project (`storeSettings`) and in
 * `app/settings.json` (currency, timezone).
 */
@Injectable()
export class StoreOwnerService {
  constructor(
    private readonly db: AppDbService,
    private readonly code: CodeStoreService,
    private readonly entitlements: EntitlementService,
    private readonly refresh: DataRefreshScheduler,
    @InjectRepository(ProjectRow) private readonly projects: Repository<ProjectEntity>,
    @InjectQueue(QUEUE_NAMES.store) private readonly queue: Queue,
    private readonly payments: CardPaymentsService,
  ) {}

  async overview(project: ProjectEntity): Promise<StoreOverview> {
    const files = await this.code.readFiles(project.id);
    const settings = parseStoreSettings(project.storeSettings);
    const appSettings = this.appSettings(files);
    // SHARED-DATA-PLAN: a project using another's data sees its home's products, but the shop stays in the home.
    const store = project.dataHomeId ? null : storeCollections(this.schemaOf(files));
    const planIncludesStore = storeIncluded(await this.entitlements.currentPlan(project.userId));
    if (!store) {
      return {
        hasStore: false,
        settings,
        currency: appSettings.currency,
        timezone: appSettings.timezone,
        planIncludesStore,
        readiness: [],
        newOrders: 0,
        week: { orders: 0, sales: 0 },
        card: this.payments.status(project),
      };
    }
    const [counts, week, activeProducts] = await this.db.withAppScope(
      project.id,
      'live',
      async (scope) => {
        const statusCounts = await this.counts(scope.manager, scope.projectId, scope.env);
        const [weekRow] = (await scope.manager.query(
          `SELECT count(*)::int AS orders, coalesce(sum(total), 0)::bigint AS sales FROM app_orders
          WHERE "projectId" = $1 AND env = $2 AND "confirmedAt" IS NOT NULL AND status <> 'CANCELLED'
            AND "createdAt" >= (date_trunc('week', now() AT TIME ZONE $3) AT TIME ZONE $3)`,
          [scope.projectId, scope.env, appSettings.timezone],
        )) as { orders: number; sales: string }[];
        const [productRow] = (await scope.manager.query(
          `SELECT count(*)::int AS n FROM app_records
          WHERE "projectId" = $1 AND env = $2 AND collection = $3 AND "deletedAt" IS NULL
            AND coalesce(data->>'active', 'true') = 'true' AND jsonb_typeof(data->'price') = 'number'`,
          [scope.projectId, scope.env, store.products.name],
        )) as { n: number }[];
        return [
          statusCounts,
          { orders: weekRow?.orders ?? 0, sales: Number(weekRow?.sales ?? 0) },
          productRow?.n ?? 0,
        ] as const;
      },
    );
    return {
      hasStore: true,
      settings,
      currency: appSettings.currency,
      timezone: appSettings.timezone,
      planIncludesStore,
      readiness: [
        ...this.readiness(files, settings, activeProducts, planIncludesStore, project),
        ...((await this.atOrdersCeiling(project)) ? (['orders_ceiling'] as const) : []),
      ],
      newOrders: counts.NEW,
      week,
      card: this.payments.status(project),
    };
  }

  /** SR0.3: the account's live orders this month reached its plan's ceiling (checkout takes requests until the 1st). */
  private async atOrdersCeiling(project: ProjectEntity): Promise<boolean> {
    const [row] = await this.projects.manager.query<{ n: string }[]>(
      `SELECT orngpages_owner_orders_month($1)::text AS n`,
      [project.id],
    );
    const plan = await this.entitlements.currentPlan(project.userId);
    return Number(row?.n ?? 0) >= ordersCeiling(plan);
  }

  /** DY3.12: what stops buyers from ordering. Advice for the owner and the AI; publishing isn't blocked by it. */
  private readiness(
    files: ReadonlyMap<string, string>,
    settings: StoreSettings,
    activeProducts: number,
    planIncludesStore: boolean,
    project: Pick<ProjectEntity, 'cardPayments'>,
  ): StoreReadinessIssue[] {
    const pages = (() => {
      try {
        return readManifest(files).pages.map((page) => page.path);
      } catch {
        return [];
      }
    })();
    const issues: StoreReadinessIssue[] = [];
    if (!planIncludesStore) {
      issues.push('plan');
    }
    if (!settings.open) {
      issues.push('paused');
    }
    if (activeProducts === 0) {
      issues.push('no_products');
    }
    if (enabledFulfilments(settings).length === 0) {
      issues.push('no_fulfilment');
    }
    if (settings.pickup.enabled && !settings.pickup.address.trim()) {
      issues.push('pickup_address_missing');
    }
    const card = project.cardPayments;
    if (settings.card.enabled && card?.webhook === 'missing') {
      issues.push('card_webhook_missing');
    }
    if (paymentChoices(settings, card !== null && card.webhook !== 'missing').length === 0) {
      issues.push('no_payment');
    }
    if (settings.payments.bankTransfer.enabled && !settings.payments.bankTransfer.details.trim()) {
      issues.push('bank_details_missing');
    }
    if (!pages.includes('/checkout')) {
      issues.push('no_checkout_page');
    }
    const policy = (() => {
      try {
        return readManifest(files).pages.find((page) => POLICY_PATH_RE.test(page.path)) ?? null;
      } catch {
        return null;
      }
    })();
    if (!policy) {
      issues.push('no_policy_page');
    } else if (files.get(policy.file)?.includes('data-placeholder')) {
      issues.push('policy_placeholders');
    }
    return issues;
  }

  private schemaOf(files: ReadonlyMap<string, string>) {
    try {
      const raw = files.get('app/schema.json');
      return raw ? (JSON.parse(raw) as Parameters<typeof storeCollections>[0]) : null;
    } catch {
      return null;
    }
  }

  private appSettings(files: ReadonlyMap<string, string>) {
    const raw = files.get(APP_SETTINGS_PATH);
    try {
      const parsed = raw ? AppSettingsSchema.safeParse(JSON.parse(raw)) : null;
      return parsed?.success ? parsed.data : DEFAULT_APP_SETTINGS;
    } catch {
      return DEFAULT_APP_SETTINGS;
    }
  }

  /** DY3.9: settings save at once; currency and timezone are code (`app/settings.json`), a new version to publish. */
  async updateSettings(
    project: ProjectEntity,
    userId: string,
    update: StoreSettingsUpdate,
  ): Promise<StoreOverview> {
    // DY4: card payments can only be on once Stripe is connected (Settings → Store → Card payments).
    const storeSettings = {
      ...update.settings,
      card: { enabled: update.settings.card.enabled && project.cardPayments !== null },
    };
    await this.projects.update(project.id, { storeSettings });
    const files = await this.code.readFiles(project.id);
    const current = this.appSettings(files);
    const next = {
      ...current,
      ...(update.currency ? { currency: update.currency } : {}),
      ...(update.timezone ? { timezone: update.timezone } : {}),
    };
    const parsed = AppSettingsSchema.safeParse(next);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'That currency or timezone is not supported.',
      });
    }
    if (parsed.data.currency !== current.currency || parsed.data.timezone !== current.timezone) {
      const result = await this.code.applyEdits(
        project.id,
        userId,
        [
          {
            kind: 'write',
            path: APP_SETTINGS_PATH,
            content: `${JSON.stringify(parsed.data, null, 2)}\n`,
          },
        ],
        { source: 'OWNER', summary: 'Changed the store currency or timezone', userId },
      );
      if (!result.ok) {
        throw new UnprocessableEntityException({
          code: 'EDIT_FAILED',
          message: "The store settings couldn't be saved. Try again.",
        });
      }
    }
    project.storeSettings = storeSettings;
    return this.overview(project);
  }

  private async counts(
    manager: import('typeorm').EntityManager,
    projectId: string,
    env: string,
  ): Promise<Record<OrderStatus, number>> {
    const rows = (await manager.query(
      `SELECT status, count(*)::int AS n FROM app_orders
        WHERE "projectId" = $1 AND env = $2 AND "confirmedAt" IS NOT NULL GROUP BY status`,
      [projectId, env],
    )) as { status: OrderStatus; n: number }[];
    const counts = Object.fromEntries(ORDER_STATUSES.map((status) => [status, 0])) as Record<
      OrderStatus,
      number
    >;
    for (const row of rows) {
      counts[row.status] = row.n;
    }
    return counts;
  }

  /** DY3.10: one status's orders, newest first. Orders waiting for the buyer's confirmation never appear. */
  async list(
    project: ProjectEntity,
    query: {
      status?: OrderStatus;
      cursor?: string;
      search?: string;
      limit?: number;
      offset?: number;
      /** PROTOTYPE-QUALITY-PLAN: the preview's test orders, or the live site's (the default). */
      env?: AppEnv;
    },
  ): Promise<OrdersPage> {
    return this.db.withAppScope(project.id, query.env ?? 'live', async (scope) => {
      const after = decodeCursor(query.cursor);
      const params: unknown[] = [scope.projectId, scope.env];
      const where = [`o."projectId" = $1`, `o.env = $2`, `o."confirmedAt" IS NOT NULL`];
      if (query.status) {
        params.push(query.status);
        where.push(`o.status = $${params.length}`);
      }
      const search = query.search?.trim();
      if (search) {
        const asNumber = /^#?(\d{1,9})$/.exec(search)?.[1];
        if (asNumber) {
          params.push(Number(asNumber));
          where.push(`o.number = $${params.length}`);
        } else {
          params.push(`%${search.replaceAll(/[%_\\]/g, '\\$&')}%`);
          where.push(
            `(o."customerName" ILIKE $${params.length} OR o."customerEmail" ILIKE $${params.length})`,
          );
        }
      }
      const countRows = (await scope.manager.query(
        `SELECT count(*)::int AS total FROM app_orders o WHERE ${where.join(' AND ')}`,
        params,
      )) as { total: number }[];
      const limit = Math.max(1, Math.min(query.limit ?? PAGE_SIZE, 100));
      if (after) {
        params.push(after.createdAt, after.id);
        where.push(`(o."createdAt", o.id) < ($${params.length - 1}, $${params.length})`);
      }
      params.push(limit + 1, Math.max(0, query.offset ?? 0));
      const rows = (await scope.manager.query(
        `SELECT o.*, (SELECT coalesce(sum(l.quantity), 0)::int FROM app_order_lines l WHERE l."orderId" = o.id) AS "itemCount"
           FROM app_orders o WHERE ${where.join(' AND ')}
          ORDER BY o."createdAt" DESC, o.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      )) as (OrderRow & { itemCount: number })[];
      const page = rows.slice(0, limit);
      for (const row of page) {
        row.createdAt = new Date(row.createdAt);
      }
      return {
        items: page.map((row) => summary(row, row.itemCount)),
        total: countRows[0]?.total ?? 0,
        counts: await this.counts(scope.manager, scope.projectId, scope.env),
        nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!) : null,
      };
    });
  }

  private ownerView(
    order: AppOrderEntity,
    lines: AppOrderLineEntity[],
    settings: StoreSettings,
  ): OwnerOrder {
    return {
      ...summary(
        order,
        lines.reduce((sum, line) => sum + line.quantity, 0),
      ),
      paymentMethod: order.paymentMethod,
      paymentLabel: paymentLabel(order.paymentMethod, settings),
      testMode: order.paymentLivemode === false,
      customerEmail: order.customerEmail,
      customerPhone: order.customerPhone,
      address: order.address,
      note: order.note,
      subtotal: order.subtotal,
      fee: order.shippingFee,
      tax: order.tax,
      taxMode: order.taxMode,
      lines: lines.map((line) => ({
        name: line.name,
        optionsLabel: line.optionsLabel,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        lineTotal: line.lineTotal,
      })),
      cancelMessage:
        order.cancelReason && !SYSTEM_REASONS.has(order.cancelReason) ? order.cancelReason : null,
      readyAt: order.readyAt?.toISOString() ?? null,
      completedAt: order.completedAt?.toISOString() ?? null,
      cancelledAt: order.cancelledAt?.toISOString() ?? null,
    };
  }

  async get(project: ProjectEntity, id: string, env: AppEnv = 'live'): Promise<OwnerOrder> {
    return this.db.withAppScope(project.id, env, async (scope) => {
      const order = await scope.manager
        .getRepository(AppOrderEntity)
        .findOne({ where: { ...scope.where, id, confirmedAt: Not(IsNull()) } });
      if (!order) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Order not found.' });
      }
      const lines = await scope.manager
        .getRepository(AppOrderLineEntity)
        .find({ where: { ...scope.where, orderId: id }, order: { position: 'ASC' } });
      return this.ownerView(order, lines, parseStoreSettings(project.storeSettings));
    });
  }

  /**
   * An order the owner records by hand (Cloud, Database, Orders, Add row): one product and a quantity, priced from the
   * product. Live orders take stock like checkout; nobody is emailed. A preview order is test data and takes none.
   */
  async createManual(
    project: ProjectEntity,
    input: ManualOrder,
    env: AppEnv = 'live',
  ): Promise<OwnerOrder> {
    const files = await this.code.readFiles(project.id);
    const store = storeCollections(this.schemaOf(files));
    if (!store) {
      throw new NotFoundException({ code: 'NO_STORE', message: 'This project has no store.' });
    }
    // Products are the owner's content: one set, kept with the live data.
    const product = await this.db.withAppScope(project.id, 'live', async (scope) => {
      const [row] = (await scope.manager.query(
        `SELECT id, data FROM app_records
          WHERE id = $1 AND "projectId" = $2 AND env = $3 AND collection = $4 AND "deletedAt" IS NULL`,
        [input.productId, scope.projectId, scope.env, store.products.name],
      )) as { id: string; data: Record<string, unknown> }[];
      return row;
    });
    const price = product?.data.price;
    if (!product || typeof price !== 'number') {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Pick a product that has a price.',
        details: { problems: [{ field: 'product', message: 'Pick a product that has a price' }] },
      });
    }
    const orderId = uuidv7();
    const total = price * input.quantity;
    const currency = this.appSettings(files).currency;
    await this.db.withAppScope(project.id, env, async (scope) => {
      const now = new Date();
      const taken =
        env === 'live'
          ? await takeStock(scope, [{ stockRecordId: product.id, quantity: input.quantity }])
          : false;
      await scope.manager.getRepository(AppOrderEntity).insert({
        id: orderId,
        ...scope.where,
        number: await nextOrderNumber(scope),
        status: 'NEW',
        paymentStatus: input.paid ? 'PAID' : 'UNPAID',
        paymentMethod: input.paymentMethod,
        confirmedAt: now,
        stockTakenAt: taken ? now : null,
        currency,
        subtotal: total,
        total,
        fulfilment: input.fulfilment,
        customerName: input.customerName,
        customerEmail: input.customerEmail ?? '',
        customerPhone: input.customerPhone ?? null,
        note: input.note ?? null,
        // Nobody holds a link to a hand-made order.
        accessTokenHash: hashOrderToken(randomUUID()),
      });
      await scope.manager.getRepository(AppOrderLineEntity).insert({
        id: uuidv7(),
        orderId,
        projectId: scope.projectId,
        env: scope.env,
        productId: product.id,
        variantId: null,
        name: typeof product.data.name === 'string' ? product.data.name : 'Product',
        optionsLabel: '',
        unitPrice: price,
        quantity: input.quantity,
        lineTotal: total,
        position: 0,
      });
    });
    if (env === 'live') {
      await this.refresh.changed(project.id);
    }
    return this.get(project, orderId, env);
  }

  /** DY3.10: Mark ready, Completed, Cancel (stock returned, buyer emailed). */
  /** SR8.3: a non-card order the owner was paid for (cash, bank transfer, their own method). Card orders follow Stripe. */
  async markPaid(project: ProjectEntity, id: string, env: AppEnv = 'live'): Promise<OwnerOrder> {
    await this.db.withAppScope(project.id, env, async (scope) => {
      const repo = scope.manager.getRepository(AppOrderEntity);
      const order = await repo.findOne({
        where: { ...scope.where, id, confirmedAt: Not(IsNull()) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Order not found.' });
      }
      if (order.paymentMethod === 'STRIPE') {
        throw new ConflictException({
          code: 'CARD_ORDER',
          message: 'Card payments are marked paid by Stripe.',
        });
      }
      if (order.paymentStatus === 'UNPAID') {
        await repo.update({ ...scope.where, id }, { paymentStatus: 'PAID' });
      }
    });
    return this.get(project, id, env);
  }

  async setStatus(
    project: ProjectEntity,
    id: string,
    update: OrderStatusUpdate,
    env: AppEnv = 'live',
  ): Promise<OwnerOrder> {
    const result = await this.db.withAppScope(project.id, env, async (scope) => {
      const repo = scope.manager.getRepository(AppOrderEntity);
      const order = await repo.findOne({
        where: { ...scope.where, id, confirmedAt: Not(IsNull()) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Order not found.' });
      }
      if (order.status === update.status) {
        return { returned: false, changed: false };
      }
      if (!ORDER_TRANSITIONS[order.status].includes(update.status)) {
        throw new ConflictException({
          code: 'INVALID_TRANSITION',
          message: `A ${order.status.toLowerCase()} order can't be marked ${update.status.toLowerCase()}.`,
        });
      }
      const now = new Date();
      let returned = false;
      if (update.status === 'CANCELLED' && order.stockTakenAt) {
        const lines = await scope.manager
          .getRepository(AppOrderLineEntity)
          .find({ where: { ...scope.where, orderId: id } });
        await returnStock(scope, lines);
        returned = true;
      }
      const changes: Partial<AppOrderEntity> = {
        status: update.status,
        ...(update.status === 'READY' ? { readyAt: now } : {}),
        ...(update.status === 'COMPLETED' ? { completedAt: now } : {}),
        ...(update.status === 'CANCELLED'
          ? {
              cancelledAt: now,
              cancelReason: update.message?.trim() || 'cancelled',
              stockTakenAt: null,
            }
          : {}),
      };
      await repo.update({ ...scope.where, id }, changes);
      return { returned, changed: true };
    });
    // A preview's test order is never emailed.
    if (
      env === 'live' &&
      result.changed &&
      (update.status === 'READY' || update.status === 'CANCELLED')
    ) {
      const job: OrderStatusJob = { projectId: project.id, orderId: id, status: update.status };
      await this.queue.add(STORE_JOBS.orderStatus, job, {
        attempts: 5,
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      });
    }
    if (result.returned) {
      await this.refresh.changed(project.id);
    }
    return this.get(project, id, env);
  }

  /** DY3.10: the filtered list as CSV (up to `CSV_LIMIT` orders). */
  async csv(project: ProjectEntity, status?: OrderStatus, env: AppEnv = 'live'): Promise<string> {
    const rows = await this.db.withAppScope(project.id, env, async (scope) => {
      const orders = await scope.manager.getRepository(AppOrderEntity).find({
        where: { ...scope.where, confirmedAt: Not(IsNull()), ...(status ? { status } : {}) },
        order: { createdAt: 'DESC' },
        take: CSV_LIMIT,
      });
      const lines: { orderId: string; name: string; optionsLabel: string; quantity: number }[] =
        orders.length
          ? await scope.manager.query(
              `SELECT "orderId", name, "optionsLabel", quantity FROM app_order_lines
                WHERE "projectId" = $1 AND env = $2 AND "orderId" = ANY($3) ORDER BY position`,
              [scope.projectId, scope.env, orders.map((order) => order.id)],
            )
          : [];
      return orders.map((order) => ({
        order,
        items: lines
          .filter((line) => line.orderId === order.id)
          .map(
            (line) =>
              `${line.quantity} x ${line.name}${line.optionsLabel ? ` (${line.optionsLabel})` : ''}`,
          )
          .join('; '),
      }));
    });
    const money = centsText;
    const header = [
      'Order',
      'Date',
      'Status',
      'Payment',
      'Buyer',
      'Email',
      'Phone',
      'Fulfilment',
      'Address',
      'Items',
      'Subtotal',
      'Delivery or shipping',
      'Tax',
      'Total',
      'Currency',
      'Note',
    ];
    const body = rows.map(({ order, items }) =>
      [
        order.number,
        order.createdAt.toISOString(),
        order.status,
        order.paymentStatus,
        order.customerName,
        order.customerEmail,
        order.customerPhone,
        order.fulfilment,
        order.address
          ? [
              order.address.line1,
              order.address.line2,
              order.address.city,
              order.address.region,
              order.address.postalCode,
            ]
              .filter(Boolean)
              .join(', ')
          : '',
        items,
        money(order.subtotal),
        money(order.shippingFee),
        money(order.tax),
        money(order.total),
        order.currency,
        order.note,
      ]
        .map(csvCell)
        .join(','),
    );
    return `${[header.join(','), ...body].join('\r\n')}\r\n`;
  }
}
