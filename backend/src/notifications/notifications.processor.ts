import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { ORDER_EMAILS_PER_DAY } from '@repo/shared/app';
import { MICROS_PER_CREDIT } from '@repo/shared/plans';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { PhoneAlertsService } from '../alerts/phone-alerts.service';
import { AssistantBotEntity, ProjectEntity, UserEntity } from '../database/entities';
import { type MailMessage, type MailTransport, SEND_MAIL_JOB } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import {
  domainBrokenTemplate,
  domainConnectedTemplate,
  formMessageTemplate,
  formRefusedTemplate,
  billingSubject,
  BILLING_SENDER_NAME,
  paymentFailedTemplate,
  publishFailedTemplate,
  subscriptionEndingSoonTemplate,
  subscriptionLapsedTemplate,
  supportEmailOf,
} from '../mail/templates/notification-emails';
import { newOrderTemplate, orderSummaryTemplate } from '../mail/templates/store-emails';
import { emailBrandFor } from '../mail/templates/base-layout';
import { BOT_CAP_SUBJECT, botCapEmail } from '../mail/templates/bot-cap-email';
import { BOT_WEBHOOK_SUBJECT, botWebhookEmail } from '../mail/templates/bot-webhook-email';
import { QUEUE_NAMES } from '../queue/queue-names';
import { captureException } from '../observability/sentry';
import { NotificationsService } from './notifications.service';
import { formRefusedText } from '../forms-api/form-refusals';

interface SendNotificationEmailJobData {
  notificationId: string;
}

/** CE4.4: one phone alert for an hour's grouped messages from outside sites (`FormMessagesService`). */
interface MessageAlertSummaryJobData {
  projectId: string;
  userId: string;
  from: string;
  to: string;
}

/** Consumes the `notifications` queue (B11.5.1-2, B14.4.1): `send-notification-email` — enqueued by
 * `NotificationsService.create()`/`FormMessagesService.deliver()` for every notification row, and
 * re-enqueued by `sweep-unsent-emails` for anything that slipped through — renders and sends the matching
 * email; `send-message-alert` sends a form message's phone alert. BullMQ's default 5-attempts/exponential-backoff job options (`QueueModule`) cover B11.5.2's retry
 * requirement; a still-failing job after all attempts stays in the queue's failed set as the dead letter,
 * reported to Sentry (B14.2.1) so it doesn't just sit there unnoticed. */
@Processor(QUEUE_NAMES.notifications)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly notifications: NotificationsService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(AssistantBotEntity) private readonly bots: Repository<AssistantBotEntity>,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly config: AppConfigService,
    private readonly alerts: PhoneAlertsService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    try {
      if (job.name === 'send-notification-email') {
        await this.handleSendEmail(job.data as SendNotificationEmailJobData);
        return;
      }
      if (job.name === 'send-bot-cap-email') {
        await this.sendBotCapEmail(job.data as { botId: string });
        return;
      }
      if (job.name === 'send-bot-webhook-email') {
        await this.sendBotWebhookEmail(job.data as { webhookId: string });
        return;
      }
      if (job.name === SEND_MAIL_JOB) {
        // OS2.2.3: an email another process couldn't send (no keys there), sent here with the Keys page's.
        await this.mail.send(job.data as MailMessage);
        return;
      }
      if (job.name === 'send-message-alert') {
        await this.sendMessageAlert(job.data as SendNotificationEmailJobData);
        return;
      }
      if (job.name === 'send-message-alert-summary') {
        await this.sendMessageAlertSummary(job.data as MessageAlertSummaryJobData);
        return;
      }
      if (job.name === 'sweep-unsent-emails') {
        await this.notifications.sweepUnsentEmails();
      }
      if (job.name === 'send-order-summaries') {
        await this.sendOrderSummaries();
      }
    } catch (error) {
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        this.logger.error(
          `notifications.exhausted job=${job.name} id=${job.id} attempts=${attempts}`,
          error instanceof Error ? error.stack : error,
        );
        captureException(error);
      }
      throw error;
    }
  }

  private async handleSendEmail(data: SendNotificationEmailJobData): Promise<void> {
    const notification = await this.notifications.findById(data.notificationId);
    if (!notification) {
      return;
    }
    const user = await this.users.findOne({ where: { id: notification.userId } });
    if (!user) {
      return;
    }
    const payload = (notification.payload ?? {}) as Record<string, unknown>;
    const text = (key: string): string | null => {
      const value = payload[key];
      return typeof value === 'string' ? value : null;
    };
    const { APP_URL } = this.config.get('core');

    let subject: string;
    let replyTo: string | undefined;
    let fromName: string | undefined;
    // Only billing emails use it, and those are hosted-only (where EMAIL_FROM is required).
    const supportEmail = (): string => supportEmailOf(this.config.get('mail')) ?? '';
    let rendered: ReturnType<typeof formMessageTemplate>;
    switch (notification.type) {
      case 'NEW_LEAD': {
        const name = text('name') ?? 'Someone';
        // A message from a site's contact form. M4.3: an owner with several sites sees which one it came in on.
        const site = notification.projectId
          ? await this.projects.findOne({
              where: { id: notification.projectId },
              select: { id: true, name: true },
              withDeleted: true,
            })
          : null;
        subject = site ? `New message on ${site.name} from ${name}` : `New message from ${name}`;
        replyTo = text('email') ?? undefined;
        rendered = formMessageTemplate({
          name,
          email: text('email'),
          phone: text('phone'),
          message: text('message'),
          // LF3.4: every answer the form had.
          fields: Array.isArray(payload.fields)
            ? (payload.fields as { name: string; label: string; value: string | string[] }[])
            : undefined,
          // CE4.5: a message from a downloaded copy names the site it came from.
          formSource: [
            text('source') ?? 'contact form',
            text('origin')?.replace(/^https?:\/\//, ''),
          ]
            .filter(Boolean)
            .join(' on '),
          siteName: site?.name ?? null,
          // ORNGBOT-APP-PLAN BA8, BA15.9: OrngBot's leads open on their bot in the OrngBot app. ORNGBOT-AUTH-PLAN
          // BS3.5: only an OrngBot account can open it; OrngPages' AI bots are seen in the project's AI tab.
          viewUrl:
            text('botId') && user.product === 'bot'
              ? {
                  label: `See the conversation in ${ASSISTANT_PRODUCT_NAME}`,
                  url: `${this.config.get('assistant').ASSISTANT_APP_URL}/bots/${text('botId')}/conversations`,
                }
              : null,
          brand: user.product === 'bot' ? emailBrandFor('bot') : undefined,
        });
        break;
      }
      case 'DOMAIN_CONNECTED':
        subject = 'Your domain is connected';
        rendered = domainConnectedTemplate(text('hostname') ?? 'your domain');
        break;
      case 'DOMAIN_BROKEN':
        subject = 'Your domain needs attention';
        rendered = domainBrokenTemplate(text('hostname') ?? 'your domain');
        break;
      case 'PUBLISH_FAILED':
        subject = 'Publish failed';
        rendered = publishFailedTemplate();
        break;
      // Z14.8: billing emails come from us by name, with the statement line and the support address.
      case 'PAYMENT_FAILED':
        subject = billingSubject('Payment failed');
        fromName = BILLING_SENDER_NAME;
        rendered = paymentFailedTemplate(`${APP_URL}/billing`, supportEmail());
        break;
      case 'SUBSCRIPTION_LAPSED':
        subject = billingSubject('Your plan has ended');
        fromName = BILLING_SENDER_NAME;
        rendered = subscriptionLapsedTemplate(`${APP_URL}/billing`, supportEmail());
        break;
      case 'SUBSCRIPTION_ENDING_SOON':
        subject = billingSubject('Your plan ends soon');
        fromName = BILLING_SENDER_NAME;
        rendered = subscriptionEndingSoonTemplate(`${APP_URL}/billing`, supportEmail());
        break;
      // DYNAMIC-SITES-PLAN DY3.7: like a new lead; Reply goes straight to the buyer.
      case 'NEW_ORDER': {
        // STORE-RETURN-PLAN SR0.2: past the day's cap the bell and push still come; the email waits for the summary.
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (
          (await this.notifications.countSince(user.id, 'NEW_ORDER', today)) > ORDER_EMAILS_PER_DAY
        ) {
          await this.notifications.markEmailSent(notification.id);
          return;
        }
        const site = notification.projectId
          ? await this.projects.findOne({
              where: { id: notification.projectId },
              select: { id: true, name: true },
              withDeleted: true,
            })
          : null;
        const number = typeof payload.number === 'number' ? payload.number : 0;
        const total = text('total') ?? '';
        subject = site ? `New order on ${site.name}: #${number}, ${total}` : `New order #${number}`;
        replyTo = text('email') ?? undefined;
        rendered = newOrderTemplate({
          siteName: site?.name ?? null,
          number,
          customerName: text('name') ?? 'A buyer',
          customerEmail: text('email') ?? '',
          customerPhone: text('phone'),
          total,
          fulfilment: (text('fulfilment') ?? 'PICKUP') as 'PICKUP',
          lines: Array.isArray(payload.lines)
            ? payload.lines.filter((line): line is string => typeof line === 'string')
            : [],
          note: text('note'),
          orderUrl: `${APP_URL}/projects/${notification.projectId}/store/orders?order=${text('orderId') ?? ''}`,
        });
        break;
      }
      // CODE-EXPORT-PLAN CE4.6.
      case 'FORM_REFUSED':
        subject = 'Your form is being turned away';
        rendered = formRefusedTemplate(
          formRefusedText(payload),
          `${APP_URL}/projects/${notification.projectId}/settings#form-origins`,
        );
        break;
      // CODE-EXPORT-PLAN CE5.8: the bell and the GitHub card say it; no email.
      case 'GITHUB_SYNC_FAILED':
        await this.notifications.markEmailSent(notification.id);
        return;
      case 'LEAD_WAITING':
        // Old reply reminders (the Leads tab is gone, 2026-10-15): nothing to send.
        await this.notifications.markEmailSent(notification.id);
        return;
    }

    await this.mail.send({ to: user.email, subject, replyTo, fromName, ...rendered });
    await this.notifications.markEmailSent(notification.id);
  }

  /** SECURITY-FIXES-PLAN SF8.4: a bot reached its daily cap (enqueued once a day per bot by `AnswerService`). */
  private async sendBotCapEmail({ botId }: { botId: string }): Promise<void> {
    const bot = await this.bots.findOne({
      where: { id: botId },
      select: { id: true, userId: true, name: true, dailyCapMicros: true, partnerKeyId: true },
    });
    const user = bot ? await this.users.findOne({ where: { id: bot.userId } }) : null;
    if (!bot || !user) {
      return;
    }
    // ORNGBOT-PRICING-PLAN BP0.1: a bot OrngPages' AI made is managed in the project's AI tab, not in OrngBot.
    const [project] = bot.partnerKeyId
      ? await this.bots.manager.query<{ projectId: string }[]>(
          `SELECT "projectId" FROM project_integrations WHERE kind = 'orngbot' AND "botId" = $1 LIMIT 1`,
          [bot.id],
        )
      : [];
    await this.mail.send({
      to: user.email,
      subject: BOT_CAP_SUBJECT,
      ...botCapEmail({
        botName: bot.name,
        capCredits: Math.round(bot.dailyCapMicros / MICROS_PER_CREDIT),
        product: user.product,
        settingsUrl: project
          ? `${this.config.get('core').APP_URL}/projects/${project.projectId}/ai`
          : `${this.config.get('assistant').ASSISTANT_APP_URL}/bots/${bot.id}/settings`,
      }),
    });
  }

  /** ORNGBOT-FEATURES-PLAN BF11.3: a bot's webhook stopped after failing too often. */
  private async sendBotWebhookEmail({ webhookId }: { webhookId: string }): Promise<void> {
    const [hook] = await this.bots.manager.query<{ url: string; botId: string }[]>(
      `SELECT url, "botId" FROM assistant_webhooks WHERE id = $1`,
      [webhookId],
    );
    const bot = hook
      ? await this.bots.findOne({
          where: { id: hook.botId },
          select: { id: true, userId: true, name: true },
        })
      : null;
    const user = bot ? await this.users.findOne({ where: { id: bot.userId } }) : null;
    if (!hook || !bot || !user) return;
    await this.mail.send({
      to: user.email,
      subject: BOT_WEBHOOK_SUBJECT,
      ...botWebhookEmail({
        botName: bot.name,
        url: hook.url,
        settingsUrl: `${this.config.get('assistant').ASSISTANT_APP_URL}/bots/${bot.id}/integrate?on=webhooks`,
      }),
    });
  }

  /** SR0.2: one email per account for yesterday's orders that went past the cap, listing them. */
  private async sendOrderSummaries(): Promise<void> {
    const to = new Date();
    to.setUTCHours(0, 0, 0, 0);
    const from = new Date(to.getTime() - 24 * 60 * 60 * 1000);
    const { APP_URL } = this.config.get('core');
    const accounts = await this.notifications.ordersOverCap(from, to, ORDER_EMAILS_PER_DAY);
    for (const [userId, orders] of accounts) {
      // eslint-disable-next-line no-await-in-loop -- one account at a time
      const user = await this.users.findOne({ where: { id: userId } });
      if (!user) {
        continue;
      }
      const unsent = orders.slice(ORDER_EMAILS_PER_DAY).map((order) => {
        const payload = (order.payload ?? {}) as Record<string, unknown>;
        return {
          number: typeof payload.number === 'number' ? payload.number : 0,
          name: typeof payload.name === 'string' ? payload.name : 'A buyer',
          total: typeof payload.total === 'string' ? payload.total : '',
        };
      });
      const projectId = orders[0]?.projectId;
      // eslint-disable-next-line no-await-in-loop
      await this.mail.send({
        to: user.email,
        ...orderSummaryTemplate({
          total: orders.length,
          emailed: ORDER_EMAILS_PER_DAY,
          orders: unsent,
          ordersUrl: projectId
            ? `${APP_URL}/projects/${projectId}/store/orders`
            : `${APP_URL}/projects`,
        }),
      });
    }
  }

  /** A site form's message (`NEW_LEAD`, sent by `FormMessagesService`): a push to the owner's devices and, when they
   * opted in, a text. Best effort, like every alert. */
  private async sendMessageAlert({ notificationId }: SendNotificationEmailJobData): Promise<void> {
    const notification = await this.notifications.findById(notificationId);
    if (!notification || notification.type !== 'NEW_LEAD' || !notification.projectId) {
      return;
    }
    const project = await this.projects.findOne({
      where: { id: notification.projectId },
      select: { id: true, name: true },
    });
    if (!project) {
      return;
    }
    const payload = (notification.payload ?? {}) as Record<string, unknown>;
    const name = typeof payload.name === 'string' ? payload.name : 'Someone';
    const message = typeof payload.message === 'string' ? payload.message : null;
    await this.alerts.send(notification.userId, {
      title: `New message on ${project.name}`,
      body: message ? `${name}: ${message.slice(0, 120)}` : `${name} got in touch.`,
      url: `/projects/${project.id}`,
      tag: `message-${notification.id}`,
    });
  }

  /** CODE-EXPORT-PLAN CE4.4: past 5 messages an hour from outside sites, one alert at the end of the hour for the rest
   * (texts cost money per message). Emails and the bell still come one by one. */
  private async sendMessageAlertSummary(data: MessageAlertSummaryJobData): Promise<void> {
    const project = await this.projects.findOne({
      where: { id: data.projectId },
      select: { id: true, name: true },
    });
    if (!project) {
      return;
    }
    const count = await this.notifications.countGroupedLeads(
      data.projectId,
      new Date(data.from),
      new Date(data.to),
    );
    if (count === 0) {
      return;
    }
    await this.alerts.send(data.userId, {
      title: `${count} more ${count === 1 ? 'message' : 'messages'} on ${project.name}`,
      body: 'From your forms on other sites in the last hour. Open Leads to read them.',
      url: `/projects/${project.id}/contacts`,
      tag: `message-summary-${project.id}`,
    });
  }
}
