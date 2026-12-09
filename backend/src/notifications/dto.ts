import { NotificationListSchema } from '@repo/shared/contacts';
import { createZodDto } from 'nestjs-zod';

export class NotificationListDto extends createZodDto(NotificationListSchema) {}
