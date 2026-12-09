import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { ADMIN_COOKIE_NAME, AdminSessionService } from './admin-session.service';

/** Sent by the admin app on every call. A cross-site page can't add a custom header without a CORS preflight,
 * which only the dashboard origins pass, so this doubles as CSRF protection for the cookie session. */
export const ADMIN_REQUEST_HEADER = 'x-admin-request';

export interface AdminRequest extends Request {
  admin?: { email: string; exp: number };
}

/** ADMIN-PLAN A1.2: every `/admin/*` route (they're `@Public()` to the owner `JwtAuthGuard`, and gated here). */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessionService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const claims = this.sessions.verify(request.cookies?.[ADMIN_COOKIE_NAME]);
    if (request.headers[ADMIN_REQUEST_HEADER] !== '1') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Missing admin request header.' });
    }
    request.admin = { email: claims.email, exp: claims.exp };
    return true;
  }
}
