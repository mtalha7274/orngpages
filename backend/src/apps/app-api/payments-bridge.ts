import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { type Queue, QueueEvents } from 'bullmq';
import { AppConfigService } from '../../config/app-config.service';
import { QUEUE_NAMES } from '../../queue/queue-names';
import type {
  CheckoutJob,
  CheckoutResult,
  ReleaseJob,
  WebhookJob,
  WebhookResult,
} from '../payments/payment-jobs';
import { PAYMENT_JOBS } from '../payments/payment-jobs';

/**
 * DY4.5–DY4.6: how the `apps` process gets Stripe work done without ever holding an owner's key: a job on the
 * `payments` queue, answered by the worker, waited for here. Jobs carry buyer data, so they're dropped right after.
 */
@Injectable()
export class PaymentsBridge implements OnModuleDestroy {
  private events: QueueEvents | null = null;

  constructor(
    @InjectQueue(QUEUE_NAMES.payments) private readonly queue: Queue,
    private readonly config: AppConfigService,
  ) {}

  private queueEvents(): QueueEvents {
    this.events ??= new QueueEvents(QUEUE_NAMES.payments, {
      connection: { url: this.config.get('redis').REDIS_URL },
    });
    return this.events;
  }

  async onModuleDestroy(): Promise<void> {
    await this.events?.close();
  }

  private async ask<T>(name: string, data: object, timeoutMs: number): Promise<T> {
    const events = this.queueEvents();
    await events.waitUntilReady();
    const job = await this.queue.add(name, data, {
      attempts: 1,
      removeOnComplete: { age: 60 },
      removeOnFail: { age: 60 * 60 },
    });
    return (await job.waitUntilFinished(events, timeoutMs)) as T;
  }

  checkout(job: CheckoutJob): Promise<CheckoutResult> {
    return this.ask(PAYMENT_JOBS.checkout, job, 20_000);
  }

  release(job: ReleaseJob): Promise<void> {
    return this.ask(PAYMENT_JOBS.release, job, 20_000);
  }

  webhook(job: WebhookJob): Promise<WebhookResult> {
    return this.ask(PAYMENT_JOBS.webhook, job, 25_000);
  }
}
