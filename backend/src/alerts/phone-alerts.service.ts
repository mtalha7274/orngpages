import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import webpush from 'web-push';
import { AppConfigService } from '../config/app-config.service';
import { PushSubscriptionEntity, UserEntity } from '../database/entities';
import { REDIS_CLIENT } from '../redis/redis.module';

export interface PhoneAlert {
  title: string;
  body: string;
  /** Opened when the notification is tapped (an app path). */
  url: string;
  /** Replaces an earlier notification with the same tag instead of stacking. */
  tag?: string;
}

/**
 * EXPERIENCE-PLAN U5.3/U8.4: alerts where owners look, for a new order or a message from a site's form. Push to
 * every browser/app they installed, and SMS/WhatsApp when they opted in (paid per message, capped per month). Every
 * channel is best effort and switched off when its keys aren't configured.
 */
@Injectable()
export class PhoneAlertsService {
  private readonly logger = new Logger(PhoneAlertsService.name);
  private vapidReady: boolean | null = null;

  constructor(
    @InjectRepository(PushSubscriptionEntity)
    private readonly subscriptions: Repository<PushSubscriptionEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: AppConfigService,
  ) {}

  /** The public key browsers subscribe with, or null when push isn't set up. */
  publicKey(): string | null {
    return this.pushReady() ? this.config.get('alerts').VAPID_PUBLIC_KEY! : null;
  }

  async send(userId: string, alert: PhoneAlert, withMessages = true): Promise<void> {
    await Promise.all([
      this.push(userId, alert).catch((error: unknown) =>
        this.logger.warn(`alerts.push.failed userId=${userId}`, String(error)),
      ),
      withMessages
        ? this.messages(userId, alert).catch((error: unknown) =>
            this.logger.warn(`alerts.message.failed userId=${userId}`, String(error)),
          )
        : undefined,
    ]);
  }

  private pushReady(): boolean {
    if (this.vapidReady === null) {
      const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = this.config.get('alerts');
      this.vapidReady = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
      if (this.vapidReady) {
        webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
      }
    }
    return this.vapidReady;
  }

  private async push(userId: string, alert: PhoneAlert): Promise<void> {
    if (!this.pushReady()) {
      return;
    }
    const targets = await this.subscriptions.find({ where: { userId } });
    const payload = JSON.stringify(alert);
    await Promise.all(
      targets.map(async (target) => {
        try {
          await webpush.sendNotification(
            { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
            payload,
            { TTL: 24 * 60 * 60, urgency: 'high' },
          );
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // Gone or unknown: the browser dropped this subscription.
          if (status === 404 || status === 410) {
            await this.subscriptions.delete(target.id);
          } else {
            throw error;
          }
        }
      }),
    );
  }

  /** U8.4: SMS and/or WhatsApp through Twilio, only for owners who turned them on. */
  private async messages(userId: string, alert: PhoneAlert): Promise<void> {
    const {
      TWILIO_ACCOUNT_SID,
      TWILIO_AUTH_TOKEN,
      TWILIO_SMS_FROM,
      TWILIO_WHATSAPP_FROM,
      ALERT_MESSAGES_PER_MONTH,
    } = this.config.get('alerts');
    if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
      return;
    }
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, leadAlerts: true },
    });
    const settings = user?.leadAlerts;
    if (!settings?.phone || (!settings.sms && !settings.whatsapp)) {
      return;
    }
    const { APP_URL } = this.config.get('core');
    const body = `${alert.title}: ${alert.body} ${APP_URL}${alert.url}`.slice(0, 320);
    const channels = [
      settings.sms && TWILIO_SMS_FROM ? { from: TWILIO_SMS_FROM, to: settings.phone } : null,
      settings.whatsapp && TWILIO_WHATSAPP_FROM
        ? { from: `whatsapp:${TWILIO_WHATSAPP_FROM}`, to: `whatsapp:${settings.phone}` }
        : null,
    ].filter((channel): channel is { from: string; to: string } => channel !== null);
    for (const channel of channels) {
      const month = new Date().toISOString().slice(0, 7);
      const key = `alerts:messages:${userId}:${month}`;
      // eslint-disable-next-line no-await-in-loop -- at most two channels
      const sent = await this.redis.incr(key);
      if (sent === 1) {
        // eslint-disable-next-line no-await-in-loop
        await this.redis.expire(key, 32 * 24 * 60 * 60);
      }
      if (sent > ALERT_MESSAGES_PER_MONTH) {
        this.logger.warn(`alerts.message.capped userId=${userId}`);
        return;
      }
      // eslint-disable-next-line no-await-in-loop -- at most two channels, and the cap is checked per message
      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ From: channel.from, To: channel.to, Body: body }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) {
        // eslint-disable-next-line no-await-in-loop -- the error body, once, on the way out
        throw new Error(`Twilio ${response.status}: ${(await response.text()).slice(0, 200)}`);
      }
    }
  }
}
