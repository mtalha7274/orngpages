import { Global, Logger, Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';
import { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';
import {
  type MailMessage,
  type MailTransport,
  mailReady,
  SEND_MAIL_JOB,
  withProductSender,
} from './mail-transport';
import { MAIL_TRANSPORT } from './mail.tokens';
import { ResendTransport } from './resend.transport';
import { guardForDev } from './dev-allowlist.transport';

/**
 * OPEN-SOURCE-PLAN OS2.2: reads the key and sender on every send, so a key saved on a self-hosted install's Keys page
 * works at once; the Resend client is made again only when they change. A process without them on a single-owner
 * install (the internet-facing `apps` one never loads the Keys page's keys) hands the message to the worker, which
 * has them; where there are none at all, the email is skipped and logged: email is off (OS2.2.3), and what the owner
 * needs is still in the dashboard (Leads, the bell).
 */
export class ConfiguredResendTransport implements MailTransport {
  private readonly logger = new Logger('mail');
  private current: { id: string; transport: ResendTransport } | null = null;
  private queue: Pick<Queue, 'add'> | null;

  constructor(
    private readonly config: AppConfigService,
    /** Tests pass one; otherwise made on first hand-off. */
    queue: Pick<Queue, 'add'> | null = null,
  ) {
    this.queue = queue;
  }

  async send(message: MailMessage): Promise<void> {
    const { handedOff, ...rest } = message;
    const mail = this.config.get('mail');
    if (!mailReady(mail)) {
      if (this.config.get('core').SINGLE_OWNER && !handedOff) {
        this.queue ??= new Queue(QUEUE_NAMES.notifications, {
          connection: { url: this.config.get('redis').REDIS_URL },
        });
        await this.queue.add(SEND_MAIL_JOB, { ...rest, handedOff: true } satisfies MailMessage, {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2_000 },
          removeOnComplete: true,
          removeOnFail: { age: 7 * 24 * 60 * 60 },
        });
        return;
      }
      this.logger.warn(`mail.not_set_up skipped subject=${JSON.stringify(rest.subject)}`);
      return;
    }
    const key = mail.RESEND_API_KEY ?? '';
    const from = mail.EMAIL_FROM ?? '';
    const id = `${key}\n${from}`;
    if (this.current?.id !== id) {
      this.current = { id, transport: new ResendTransport(key, from) };
    }
    await this.current.transport.send(withProductSender(rest, mail));
  }
}

// TODO Phase 2: per-customer email authentication (letting each owner send lead-notification/contact-reply
// email from their own verified sending domain, rather than every project sharing `EMAIL_FROM`) would plug
// in here — a per-project transport/from-address lookup instead of this single global one.
@Global()
@Module({
  imports: [AppConfigModule.forRoot({ requiredGroups: [] })],
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): MailTransport => {
        const mail = config.get('mail');
        // Resend's HTTPS API only, never SMTP (blocked on many networks); dev delivers to the allowlist only.
        return guardForDev(
          new ConfiguredResendTransport(config),
          config.get('core').NODE_ENV,
          mail.DEV_EMAIL_ALLOWLIST,
        );
      },
    },
  ],
  exports: [MAIL_TRANSPORT],
})
export class MailModule {}
