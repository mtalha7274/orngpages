import {
  CanActivate,
  ConflictException,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  EntitlementService,
  FREE_LIMIT_MESSAGE,
  liveLimitMessage,
} from '../plans/entitlement.service';
import { PaymentRequiredException } from '../common/exceptions/payment-required.exception';
import type { ProjectEntity } from '../database/entities';
import type { CurrentUserPayload } from './current-user.decorator';

interface RequestWithProject extends Request {
  user?: CurrentUserPayload;
  project?: ProjectEntity;
}

/** Requires an active subscription for publishing, after ProjectAccessGuard resolves the owned project. */
@Injectable()
export class EntitlementGuard implements CanActivate {
  constructor(private readonly entitlements: EntitlementService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithProject>();
    const project = request.project;
    if (!project || !request.user) {
      throw new NotFoundException();
    }

    const result = await this.entitlements.canPublish(project.userId, project);
    if (!result.allowed && result.liveLimit !== undefined) {
      throw new ConflictException({
        code: 'LIVE_PROJECT_LIMIT',
        message: liveLimitMessage(result.liveLimit),
      });
    }
    if (!result.allowed) {
      throw new PaymentRequiredException({
        code: 'PAYMENT_REQUIRED',
        message: FREE_LIMIT_MESSAGE,
      });
    }
    return true;
  }
}
