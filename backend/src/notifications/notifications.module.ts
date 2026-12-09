import { InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { AuthModule } from '../auth/auth.module';
import { NotificationEntity, ProjectEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { NotificationsQueueModule } from './notifications-queue.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

/**
 * Shared by both the api process (mounts `NotificationsController`) and the worker (needs `NotificationsService`
 * to create `PUBLISH_FAILED`/`DOMAIN_BROKEN`/`PAYMENT_FAILED` rows, B10.2.5/B12/B13, and to run
 * `NotificationsProcessor`) — the worker never starts an HTTP listener, so the controller registration there
 * is inert. Registering the sweep scheduler here too means both processes call `upsertJobScheduler` with the
 * same name/config on boot, which is an idempotent no-op the second time rather than a duplicate schedule.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([NotificationEntity, ProjectEntity]),
    NotificationsQueueModule,
    AuthModule,
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.notifications) private readonly notificationsQueue: Queue) {}

  /** B14.4.1: the lead outbox's sweep, every minute like every other scheduled sweep in this codebase. */
  async onModuleInit(): Promise<void> {
    await this.notificationsQueue.upsertJobScheduler(
      'notifications-sweep',
      { every: 60_000 },
      { name: 'sweep-unsent-emails' },
    );
    // STORE-RETURN-PLAN SR0.2: yesterday's orders past the day's email cap, in one email each morning (UTC).
    await this.notificationsQueue.upsertJobScheduler(
      'notifications-order-summary',
      { pattern: '10 0 * * *', tz: 'UTC' },
      { name: 'send-order-summaries' },
    );
  }
}
