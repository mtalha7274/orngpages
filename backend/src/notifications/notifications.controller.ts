import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ZodSerializerDto } from 'nestjs-zod';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NotificationListDto } from './dto';
import { NotificationsService } from './notifications.service';

/** `GET /notifications` etc. (F10.3). */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ZodSerializerDto(NotificationListDto)
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.notifications.list(user.id);
  }

  @Post(':notificationId/read')
  @HttpCode(204)
  async markRead(
    @CurrentUser() user: CurrentUserPayload,
    @Param('notificationId') notificationId: string,
  ): Promise<void> {
    await this.notifications.markRead(user.id, notificationId);
  }

  @Post('read-all')
  @HttpCode(204)
  async markAllRead(@CurrentUser() user: CurrentUserPayload): Promise<void> {
    await this.notifications.markAllRead(user.id);
  }
}
