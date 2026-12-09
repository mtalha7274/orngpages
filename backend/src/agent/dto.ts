import {
  ApprovalRequestSchema,
  CreateSessionRequestSchema,
  ListSessionsQuerySchema,
  SubmitMessageRequestSchema,
  UpdateSessionRequestSchema,
  DetailsSubmissionSchema,
} from '@repo/shared/agent';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class SubmitMessageRequestDto extends createZodDto(SubmitMessageRequestSchema) {}
export class DetailsSubmissionDto extends createZodDto(DetailsSubmissionSchema) {}
export class ApprovalRequestDto extends createZodDto(ApprovalRequestSchema) {}
export class CreateSessionRequestDto extends createZodDto(CreateSessionRequestSchema) {}
export class UpdateSessionRequestDto extends createZodDto(UpdateSessionRequestSchema) {}
export class ListSessionsQueryDto extends createZodDto(ListSessionsQuerySchema) {}

export const ListMessagesQuerySchema = z.object({
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export class ListMessagesQueryDto extends createZodDto(ListMessagesQuerySchema) {}
