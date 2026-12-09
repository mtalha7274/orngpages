import {
  CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import { UserEntity } from '../database/entities';
import { updateContext } from '../observability/request-context';
import { FOR_PRODUCT_KEY, type RouteProduct } from './for-product.decorator';
import { assertNotSuspended } from './suspension';
import type { CurrentUserPayload } from './current-user.decorator';
import { NO_IMPERSONATION_KEY } from './no-impersonation.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { TokenService } from './token.service';

interface RequestWithUser extends Request {
  user?: CurrentUserPayload;
}

/** OFFER-PLAN OF7.5: `lastActiveAt` is kept to the day. */
const ACTIVITY_PRECISION_MS = 24 * 60 * 60_000;

/** Global auth guard (B3.3.1): every route needs a valid access token unless marked `@Public()`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = this.extractToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing access token');
    }

    const claims = this.verify(token);
    const user = await this.users.findOne({
      where: { id: claims.sub },
      select: { id: true, email: true, product: true, suspendedAt: true, lastActiveAt: true },
    });
    if (!user) {
      throw new UnauthorizedException('Invalid access token');
    }
    // ORNGBOT-AUTH-PLAN BS1.5: an account reaches only its own product's routes (unmarked routes are OrngPages').
    const routeProduct =
      this.reflector.getAllAndOverride<RouteProduct | undefined>(FOR_PRODUCT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'pages';
    if (routeProduct !== 'any' && routeProduct !== user.product) {
      throw new ForbiddenException({
        code: 'WRONG_PRODUCT',
        message: 'This account belongs to another product. Please sign in again.',
      });
    }
    // ADMIN-PLAN A3.3/A4.2: suspended accounts stop at once; "Open as user" sessions can't reach billing or
    // account routes.
    assertNotSuspended(user);
    const impersonationId = claims.imp ?? null;
    if (
      impersonationId &&
      this.reflector.getAllAndOverride<boolean>(NO_IMPERSONATION_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      throw new ForbiddenException({
        code: 'NOT_WHILE_IMPERSONATING',
        message: "Our team can't do this while signed in as the owner.",
      });
    }
    // OFFER-PLAN OF7.5: the owner's own activity (never our team's "Open as user"), kept at most once a day. It also
    // clears an inactive account's pending deletion.
    if (
      !impersonationId &&
      user.lastActiveAt &&
      Date.now() - user.lastActiveAt.getTime() > ACTIVITY_PRECISION_MS
    ) {
      void this.users
        .query(
          `UPDATE users SET "lastActiveAt" = now(),
                  "deletionDueAt" = CASE WHEN "deletionReason" = 'inactive' THEN NULL ELSE "deletionDueAt" END,
                  "deletionNoticeDays" = CASE WHEN "deletionReason" = 'inactive' THEN NULL ELSE "deletionNoticeDays" END,
                  "deletionReason" = CASE WHEN "deletionReason" = 'inactive' THEN NULL ELSE "deletionReason" END
            WHERE id = $1`,
          [user.id],
        )
        .catch(() => undefined);
    }
    request.user = { id: user.id, email: user.email, product: user.product, impersonationId };
    updateContext({ userId: user.id });
    return true;
  }

  private verify(token: string) {
    try {
      return this.tokens.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }

  private extractToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return null;
    }
    return header.slice('Bearer '.length);
  }
}
