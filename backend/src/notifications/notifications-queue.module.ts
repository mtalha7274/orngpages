import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUE_NAMES } from '../queue/queue-names';

/**
 * Just the `notifications` queue producer registration, with no controller or `AuthModule` import — pulled
 * out on its own so both `NotificationsModule` and `SiteHostModule` (whose `FormMessagesService` enqueues
 * `send-notification-email` directly from its durable notification outbox) can register it without each calling
 * `BullModule.registerQueue({ name: QUEUE_NAMES.notifications })` independently, which hung the whole api
 * process at boot (two separate registrations for the same queue name deadlocked `@nestjs/bullmq`'s internal
 * setup rather than erroring loudly).
 */
@Module({
  imports: [BullModule.registerQueue({ name: QUEUE_NAMES.notifications })],
  exports: [BullModule],
})
export class NotificationsQueueModule {}
