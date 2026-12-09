import {
  AlertSettingsSchema,
  type AlertSettingsResponse,
  PushSubscriptionRequestSchema,
} from '@repo/shared';
import { Body, Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createZodDto } from 'nestjs-zod';
import { Repository } from 'typeorm';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { AppConfigService } from '../config/app-config.service';
import { PushSubscriptionEntity, UserEntity } from '../database/entities';
import { PhoneAlertsService } from './phone-alerts.service';

class PushSubscriptionDto extends createZodDto(PushSubscriptionRequestSchema) {}
class AlertSettingsDto extends createZodDto(AlertSettingsSchema) {}

/** EXPERIENCE-PLAN U5.3/U8.4: where alerts for new orders and form messages go (push, SMS, WhatsApp). */
@Controller()
export class AlertsController {
  constructor(
    @InjectRepository(PushSubscriptionEntity)
    private readonly subscriptions: Repository<PushSubscriptionEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly alerts: PhoneAlertsService,
    private readonly config: AppConfigService,
  ) {}

  @Get('me/alerts')
  async get(@CurrentUser() user: CurrentUserPayload): Promise<AlertSettingsResponse> {
    const row = await this.users.findOneOrFail({ where: { id: user.id } });
    return this.toResponse(row);
  }

  @Put('me/alerts')
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: AlertSettingsDto,
  ): Promise<AlertSettingsResponse> {
    await this.users.update(user.id, {
      leadAlerts: body.leadAlerts,
      // RE-ENGAGEMENT-PLAN RE0: the "Reminders and monthly report" switch (an email's unsubscribe turns it off).
      ...(body.reminders === undefined
        ? {}
        : { engagementOptOutAt: body.reminders ? null : new Date() }),
    });
    return this.toResponse(await this.users.findOneOrFail({ where: { id: user.id } }));
  }

  @Post('me/push-subscriptions')
  @HttpCode(204)
  async subscribe(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: PushSubscriptionDto,
  ): Promise<void> {
    await this.subscriptions.upsert(
      { userId: user.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth },
      ['endpoint'],
    );
  }

  @Delete('me/push-subscriptions')
  @HttpCode(204)
  async unsubscribe(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: { endpoint?: string },
  ): Promise<void> {
    if (body.endpoint) {
      await this.subscriptions.delete({ userId: user.id, endpoint: body.endpoint });
    }
  }

  private toResponse(user: UserEntity): AlertSettingsResponse {
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_FROM, TWILIO_WHATSAPP_FROM } =
      this.config.get('alerts');
    const twilio = Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN);
    const pushPublicKey = this.alerts.publicKey();
    return {
      leadAlerts: user.leadAlerts ?? { sms: false, whatsapp: false, phone: null },
      reminders: user.engagementOptOutAt === null,
      pushAvailable: pushPublicKey !== null,
      pushPublicKey,
      smsAvailable: twilio && Boolean(TWILIO_SMS_FROM),
      whatsappAvailable: twilio && Boolean(TWILIO_WHATSAPP_FROM),
    };
  }
}
