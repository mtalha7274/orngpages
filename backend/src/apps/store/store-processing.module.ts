import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity, PushSubscriptionEntity, UserEntity } from '../../database/entities';
import { PhoneAlertsService } from '../../alerts/phone-alerts.service';
import { NotificationsModule } from '../../notifications/notifications.module';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { RedisModule } from '../../redis/redis.module';
import { AppRecordsModule } from '../app-records.module';
import { StoreProcessor } from './store.processor';

/** DY3.5–3.7: the store queue's consumer (worker only). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, UserEntity, PushSubscriptionEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.store }),
    AppRecordsModule,
    NotificationsModule,
    RedisModule,
  ],
  providers: [StoreProcessor, PhoneAlertsService],
})
export class StoreProcessingModule {}
