import type { AccountProduct } from '@repo/shared';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

export interface CurrentUserPayload {
  id: string;
  email: string;
  /** ORNGBOT-AUTH-PLAN BS0.1: the product the account belongs to. Always set by `JwtAuthGuard`; absent only on the
   * payloads internal code builds (the agent runner, tests), which are OrngPages'. */
  product?: AccountProduct;
  /** ADMIN-PLAN A4: the "Open as user" session (`admin_actions` row id) when our team is signed in as them. */
  impersonationId?: string | null;
}

interface RequestWithUser {
  user?: CurrentUserPayload;
}

/** Set by `JwtAuthGuard` from the access token's claims (B3.3.2). */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CurrentUserPayload => {
    const request = ctx.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) {
      throw new Error('CurrentUser() used outside an authenticated route');
    }
    return request.user;
  },
);
