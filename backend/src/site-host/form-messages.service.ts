import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import type { ContactField } from '@repo/shared/contacts';
import { Repository } from 'typeorm';
import { NotificationEntity, type ProjectEntity } from '../database/entities';
import { EventBus } from '../events/event-bus.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { REDIS_CLIENT } from '../redis/redis.module';
import { normalizePhone } from './phone';

/** CODE-EXPORT-PLAN CE4.4: phone alerts one by one for this many outside messages an hour, then one summary. */
export const OUTSIDE_ALERTS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

export interface FormMessage {
  /** The lead it joined (the Leads tab), for the bell's link. */
  contactId?: string;
  formKey: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  /** CLONE-IMPORT-PLAN LF3.4: every answer, in the form's order, for the email. */
  fields?: ContactField[];
  /** CODE-EXPORT-PLAN CE4.5: the outside site it came from (an exported copy), else absent. */
  origin?: string;
}

/**
 * A message from a site's contact form (`POST /_forms/contact`), delivered to the owner: a bell notification
 * (`NEW_LEAD`, which holds the whole message), an email with the visitor as reply-to, and a phone alert. The lead
 * itself is kept by `ContactsService` first. The notification row is the durable record of the alert: if the enqueue
 * below never lands, `sweepUnsentEmails` still sends the email. No `NotificationsModule`
 * here: it would bring `AuthModule`'s global guard into the public `sites` process.
 */
@Injectable()
export class FormMessagesService {
  constructor(
    @InjectRepository(NotificationEntity)
    private readonly notifications: Repository<NotificationEntity>,
    @InjectQueue(QUEUE_NAMES.notifications) private readonly queue: Queue,
    private readonly events: EventBus,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** E.164, with the site's own country as the default region (B11.1.3). */
  normalizePhone(project: ProjectEntity, raw: string): string | null {
    return normalizePhone(raw, project.siteSettings.address?.country ?? 'US');
  }

  async deliver(project: ProjectEntity, message: FormMessage): Promise<void> {
    const grouped = message.origin ? await this.overHourlyAlerts(project.id) : null;
    const notification = await this.notifications.save(
      this.notifications.create({
        userId: project.userId,
        projectId: project.id,
        type: 'NEW_LEAD',
        payload: {
          ...(message.contactId ? { contactId: message.contactId } : {}),
          name: message.name || 'Someone',
          email: message.email,
          phone: message.phone,
          message: message.message,
          ...(message.fields?.length ? { fields: message.fields } : {}),
          source: `contact-form:${message.formKey}`,
          ...(message.origin ? { origin: message.origin } : {}),
          ...(grouped ? { alertGrouped: true } : {}),
        },
      }),
    );
    await this.events.publish(project.userId, {
      type: 'notification.created',
      notificationId: notification.id,
    });
    await this.queue.add(
      'send-notification-email',
      { notificationId: notification.id },
      { priority: 1, jobId: `send-notification-email-${notification.id}` },
    );
    // Push and SMS/WhatsApp, best effort: the row above already guarantees the email.
    if (grouped) {
      // CE4.4: one summary at the end of the hour (the job id keeps it to one).
      await this.queue
        .add(
          'send-message-alert-summary',
          {
            projectId: project.id,
            userId: project.userId,
            from: new Date(grouped.from).toISOString(),
            to: new Date(grouped.to).toISOString(),
          },
          {
            jobId: `send-message-alert-summary-${project.id}-${grouped.from}`,
            delay: Math.max(0, grouped.to - Date.now()),
          },
        )
        .catch(() => undefined);
      return;
    }
    await this.queue
      .add(
        'send-message-alert',
        { notificationId: notification.id },
        { jobId: `send-message-alert-${notification.id}` },
      )
      .catch(() => undefined);
  }

  /** CE4.4: this hour's window when its outside messages are past `OUTSIDE_ALERTS_PER_HOUR`, else null. A Redis
   * outage alerts one by one, as before. */
  private async overHourlyAlerts(projectId: string): Promise<{ from: number; to: number } | null> {
    const from = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
    const key = `form-alerts:outside:${projectId}:${from}`;
    const count = await this.redis.incr(key).catch(() => 0);
    if (count === 1) {
      await this.redis.expire(key, 2 * 60 * 60).catch(() => undefined);
    }
    return count > OUTSIDE_ALERTS_PER_HOUR ? { from, to: from + HOUR_MS } : null;
  }
}
