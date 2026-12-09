import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnalyticsCollectionModule } from '../analytics/analytics-collection.module';
import { ContactsModule } from '../contacts/contacts.module';
import { NotificationEntity } from '../database/entities';
import { NotificationsQueueModule } from '../notifications/notifications-queue.module';
import { RedisModule } from '../redis/redis.module';
import { FormMessagesService } from './form-messages.service';
import { FormRateLimiter } from './form-rate-limiter';
import { FormSubmissionService } from './form-submission.service';

/**
 * Taking a site form's post (B11.1), shared by the `sites` process (`/_forms/contact`) and the api's endpoint for
 * exported copies (`forms-api`, CODE-EXPORT-PLAN CE4). No `AuthModule` here: its global guard would lock the public
 * `sites` process out of its own pages.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([NotificationEntity]),
    RedisModule,
    NotificationsQueueModule,
    ContactsModule,
    AnalyticsCollectionModule,
  ],
  providers: [FormSubmissionService, FormMessagesService, FormRateLimiter],
  exports: [FormSubmissionService, FormMessagesService, FormRateLimiter],
})
export class FormIngestionModule {}
