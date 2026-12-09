import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/public.decorator';
import { AdminGuard } from './admin.guard';

/** An admin-only controller: skips the owner `JwtAuthGuard` and requires the admin session instead. */
export const AdminRoute = () => applyDecorators(Public(), UseGuards(AdminGuard));

/** The caller's IP, for the audit log. */
export const ClientIp = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | null =>
    ctx.switchToHttp().getRequest<Request>().ip ?? null,
);
