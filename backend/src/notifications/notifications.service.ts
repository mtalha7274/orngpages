import type { NotificationList } from '@repo/shared/contacts';
import { leadNotifySeconds } from '../observability/metrics';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { Between, In, IsNull, LessThan, MoreThanOrEqual, Not, Repository } from 'typeorm';
import { type DbNotificationType, NotificationEntity, ProjectEntity } from '../database/entities';
import { EventBus } from '../events/event-bus.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { toNotificationResponse } from './notification-mapper';

/** B14.4.1: how stale an unsent notification needs to be before the sweep re-enqueues it — long enough that
 * a normally-processing job (including BullMQ's own retry backoff) isn't mistaken for a lost one. */
const SWEEP_AGE_MS = 60_000;

/** Bell notifications (B11.5) and the `PUBLISH_FAILED`/`DOMAIN_*`/`PAYMENT_FAILED` rows other modules create
 * (B10.2.5, B12, B13). `create()` both fires the in-app event immediately and enqueues the email side
 * separately (`NotificationsProcessor`), so a slow mail provider never holds up the bell/toast. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(NotificationEntity)
    private readonly notifications: Repository<NotificationEntity>,
    @InjectQueue(QUEUE_NAMES.notifications) private readonly notificationsQueue: Queue,
    private readonly events: EventBus,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  async create(
    userId: string,
    projectId: string | null,
    type: DbNotificationType,
    payload: unknown = {},
  ): Promise<NotificationEntity> {
    const notification = await this.notifications.save(
      this.notifications.create({ userId, projectId, type, payload }),
    );
    await this.events.publish(userId, {
      type: 'notification.created',
      notificationId: notification.id,
    });
    await this.enqueueEmail(notification.id);
    return notification;
  }

  private async enqueueEmail(notificationId: string): Promise<void> {
    // A deterministic job id (B14.4.1) makes this safe to call twice for the same notification — once from
    // `create()`/`FormMessagesService.deliver()`, and again from `sweepUnsentEmails` if the first
    // enqueue never landed (a crash or Redis outage right after commit): BullMQ no-ops `add()` while a job
    // with this id is still waiting/active/delayed, the same idempotent-jobId pattern used for publish jobs.
    await this.notificationsQueue.add(
      'send-notification-email',
      { notificationId },
      { jobId: `send-notification-email-${notificationId}` },
    );
  }

  /** B14.4.1: the outbox's safety net. Every notification row is durable the moment it's inserted (including a
   * form message's `NEW_LEAD`, written by `FormMessagesService`), so a notification still unsent a minute after creation means its original enqueue never landed (e.g. a
   * crash or Redis outage right after commit), not that it's still processing normally. Run every minute by
   * `NotificationsModule`'s scheduler. */
  async sweepUnsentEmails(): Promise<void> {
    const due = await this.notifications.find({
      where: { emailSentAt: IsNull(), createdAt: LessThan(new Date(Date.now() - SWEEP_AGE_MS)) },
      take: 200,
    });
    for (const notification of due) {
      // eslint-disable-next-line no-await-in-loop
      await this.enqueueEmail(notification.id);
    }
    if (due.length > 0) {
      this.logger.warn(`notifications.sweep_reenqueued count=${due.length}`);
    }
  }

  async list(userId: string): Promise<NotificationList> {
    // Reply reminders for leads stay out: the Leads tab they pointed to is gone (2026-10-15).
    const shown = { userId, type: Not('LEAD_WAITING' as const) };
    const rows = await this.notifications.find({
      where: shown,
      order: { createdAt: 'DESC' },
      take: 50,
    });
    const unreadCount = await this.notifications.count({ where: { ...shown, readAt: IsNull() } });
    // M4.3: each notification names its site (deleted ones included, while they're restorable).
    const projectIds = [...new Set(rows.flatMap((row) => (row.projectId ? [row.projectId] : [])))];
    const names = new Map(
      (projectIds.length > 0
        ? await this.projects.find({
            where: { id: In(projectIds) },
            select: { id: true, name: true },
            withDeleted: true,
          })
        : []
      ).map((project) => [project.id, project.name]),
    );
    return {
      items: rows.map((row) =>
        toNotificationResponse(row, row.projectId ? (names.get(row.projectId) ?? null) : null),
      ),
      unreadCount,
    };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    await this.notifications.update({ id: notificationId, userId }, { readAt: new Date() });
  }

  async markAllRead(userId: string): Promise<void> {
    await this.notifications.update({ userId, readAt: IsNull() }, { readAt: new Date() });
  }

  async markEmailSent(notificationId: string): Promise<void> {
    const sentAt = new Date();
    await this.notifications.update(notificationId, { emailSentAt: sentAt });
    // B11.5.3: the new-lead SLA (the notification is created when the lead comes in).
    const row = await this.notifications.findOne({
      where: { id: notificationId },
      select: { id: true, type: true, createdAt: true },
    });
    if (row?.type === 'NEW_LEAD') {
      leadNotifySeconds.observe((sentAt.getTime() - row.createdAt.getTime()) / 1000);
    }
  }

  async findById(notificationId: string): Promise<NotificationEntity | null> {
    return this.notifications.findOne({ where: { id: notificationId } });
  }

  /** STORE-RETURN-PLAN SR0.2: an account's order alerts since `from` (today's, to cap the emails). */
  async countSince(userId: string, type: DbNotificationType, from: Date): Promise<number> {
    return this.notifications.count({ where: { userId, type, createdAt: MoreThanOrEqual(from) } });
  }

  /** CODE-EXPORT-PLAN CE4.4: messages from outside sites in [from, to) whose phone alert waited for the hour's summary. */
  async countGroupedLeads(projectId: string, from: Date, to: Date): Promise<number> {
    return this.notifications
      .createQueryBuilder('n')
      .where('n.projectId = :projectId', { projectId })
      .andWhere(`n.type = 'NEW_LEAD'`)
      .andWhere('n.createdAt >= :from AND n.createdAt < :to', { from, to })
      .andWhere(`n.payload ->> 'alertGrouped' = 'true'`)
      .getCount();
  }

  /** SR0.2: order alerts in [from, to), oldest first, for the accounts that had more than `perDay` of them. */
  async ordersOverCap(
    from: Date,
    to: Date,
    perDay: number,
  ): Promise<Map<string, NotificationEntity[]>> {
    const rows = await this.notifications.find({
      where: { type: 'NEW_ORDER', createdAt: Between(from, new Date(to.getTime() - 1)) },
      order: { createdAt: 'ASC' },
    });
    const byUser = new Map<string, NotificationEntity[]>();
    for (const row of rows) {
      byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row]);
    }
    return new Map([...byUser].filter(([, list]) => list.length > perDay));
  }
}
