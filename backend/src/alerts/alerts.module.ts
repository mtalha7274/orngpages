import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { PushSubscriptionEntity, UserEntity } from '../database/entities';
import { AlertsController } from './alerts.controller';
import { PhoneAlertsService } from './phone-alerts.service';

/** Api side of the account's phone alerts (push, SMS, WhatsApp): the settings and this browser's push subscription.
 * The worker sends the alerts themselves (`PhoneAlertsService`, provided where a processor needs it). */
@Module({
  imports: [TypeOrmModule.forFeature([UserEntity, PushSubscriptionEntity]), AuthModule],
  controllers: [AlertsController],
  providers: [PhoneAlertsService],
})
export class AlertsModule {}
