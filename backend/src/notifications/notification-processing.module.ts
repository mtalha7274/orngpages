import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PhoneAlertsService } from '../alerts/phone-alerts.service';
import {
  AssistantBotEntity,
  ProjectEntity,
  PushSubscriptionEntity,
  UserEntity,
} from '../database/entities';
import { RedisModule } from '../redis/redis.module';
import { NotificationsModule } from './notifications.module';
import { NotificationsProcessor } from './notifications.processor';

/** Worker-process counterpart of `NotificationsModule`: consumes the `notifications` queue (B11.2.2, B11.5).
 * Never imported by the api process. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      ProjectEntity,
      PushSubscriptionEntity,
      AssistantBotEntity,
    ]),
    NotificationsModule,
    RedisModule,
  ],
  providers: [NotificationsProcessor, PhoneAlertsService],
})
export class NotificationsProcessingModule {}
