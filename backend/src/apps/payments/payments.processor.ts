import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { captureException } from '../../observability/sentry';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { CardPaymentsService } from './card-payments.service';
import {
  type CheckoutJob,
  type CheckoutResult,
  PAYMENT_JOBS,
  type ReleaseJob,
  type WebhookJob,
  type WebhookResult,
} from './payment-jobs';

/**
 * DYNAMIC-SITES-PLAN DY4.5–DY4.6: the `payments` queue (worker only). The `apps` process waits on checkout, release
 * and webhook jobs for their answer, so they run a few at a time and never queue behind emails.
 */
@Processor(QUEUE_NAMES.payments, { concurrency: 5 })
export class PaymentsProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    private readonly payments: CardPaymentsService,
    @InjectQueue(QUEUE_NAMES.payments) private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      PAYMENT_JOBS.sweep,
      { every: 5 * 60_000 },
      { name: PAYMENT_JOBS.sweep },
    );
  }

  async process(job: Job): Promise<CheckoutResult | WebhookResult | number | null> {
    try {
      switch (job.name) {
        case PAYMENT_JOBS.checkout:
          return await this.payments.createCheckout(job.data as CheckoutJob);
        case PAYMENT_JOBS.release:
          await this.payments.release(job.data as ReleaseJob);
          return null;
        case PAYMENT_JOBS.webhook:
          return await this.payments.handleWebhook(job.data as WebhookJob);
        case PAYMENT_JOBS.sweep:
          return await this.payments.sweepReservations();
        default:
          return null;
      }
    } catch (error) {
      captureException(error);
      throw error;
    }
  }
}
