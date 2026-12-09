import {
  AdminAdjustCreditsRequestSchema,
  AdminAiCapRequestSchema,
  AdminAuditQuerySchema,
  AdminDropOffsQuerySchema,
  AdminSendEmailRequestSchema,
  AdminCancelRequestSchema,
  AdminChangePaidPlanRequestSchema,
  AdminChargebackRequestSchema,
  AdminChangeSlugRequestSchema,
  AdminCustomLimitsRequestSchema,
  AdminDeleteUserRequestSchema,
  AdminHardDeleteRequestSchema,
  AdminLedgerQuerySchema,
  AdminLoginRequestSchema,
  AdminBotPlanRequestSchema,
  AdminManualPlanRequestSchema,
  AdminProjectsQuerySchema,
  AdminReasonRequestSchema,
  AdminRefillDateRequestSchema,
  AdminRunsQuerySchema,
  AdminBillingEventsQuerySchema,
  AdminSubscriptionsQuerySchema,
  AdminUpdateUserRequestSchema,
  AdminUsageQuerySchema,
  AdminUsersQuerySchema,
} from '@repo/shared/admin';
import { createZodDto } from 'nestjs-zod';

export class AdminLoginRequestDto extends createZodDto(AdminLoginRequestSchema) {}
export class AdminReasonRequestDto extends createZodDto(AdminReasonRequestSchema) {}
export class AdminChargebackRequestDto extends createZodDto(AdminChargebackRequestSchema) {}
export class AdminUpdateUserRequestDto extends createZodDto(AdminUpdateUserRequestSchema) {}
export class AdminDeleteUserRequestDto extends createZodDto(AdminDeleteUserRequestSchema) {}
export class AdminAdjustCreditsRequestDto extends createZodDto(AdminAdjustCreditsRequestSchema) {}
export class AdminRefillDateRequestDto extends createZodDto(AdminRefillDateRequestSchema) {}
export class AdminAiCapRequestDto extends createZodDto(AdminAiCapRequestSchema) {}
export class AdminBotPlanRequestDto extends createZodDto(AdminBotPlanRequestSchema) {}
export class AdminManualPlanRequestDto extends createZodDto(AdminManualPlanRequestSchema) {}
export class AdminChangePaidPlanRequestDto extends createZodDto(AdminChangePaidPlanRequestSchema) {}
export class AdminCustomLimitsRequestDto extends createZodDto(AdminCustomLimitsRequestSchema) {}
export class AdminCancelRequestDto extends createZodDto(AdminCancelRequestSchema) {}
export class AdminChangeSlugRequestDto extends createZodDto(AdminChangeSlugRequestSchema) {}
export class AdminHardDeleteRequestDto extends createZodDto(AdminHardDeleteRequestSchema) {}

export class AdminUsersQueryDto extends createZodDto(AdminUsersQuerySchema) {}
export class AdminProjectsQueryDto extends createZodDto(AdminProjectsQuerySchema) {}
export class AdminSubscriptionsQueryDto extends createZodDto(AdminSubscriptionsQuerySchema) {}
export class AdminLedgerQueryDto extends createZodDto(AdminLedgerQuerySchema) {}
export class AdminRunsQueryDto extends createZodDto(AdminRunsQuerySchema) {}
export class AdminAuditQueryDto extends createZodDto(AdminAuditQuerySchema) {}
export class AdminBillingEventsQueryDto extends createZodDto(AdminBillingEventsQuerySchema) {}
export class AdminUsageQueryDto extends createZodDto(AdminUsageQuerySchema) {}
export class AdminSendEmailRequestDto extends createZodDto(AdminSendEmailRequestSchema) {}
export class AdminDropOffsQueryDto extends createZodDto(AdminDropOffsQuerySchema) {}
