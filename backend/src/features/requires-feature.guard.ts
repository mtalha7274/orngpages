import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AccountFeature } from '@repo/shared';
import type { CurrentUserPayload } from '../auth/current-user.decorator';
import { AccountFeaturesService } from './account-features.service';

const FEATURE_KEY = 'orngpages:account-feature';

/** CLONE-IMPORT-PLAN AF1.3: 404 (the route doesn't exist) unless the account has the feature. After `JwtAuthGuard`. */
@Injectable()
export class RequiresFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly features: AccountFeaturesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<AccountFeature | undefined>(FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!feature) {
      return true;
    }
    const user = context.switchToHttp().getRequest<{ user?: CurrentUserPayload }>().user;
    if (!user || !(await this.features.has(user.id, feature))) {
      throw new NotFoundException();
    }
    return true;
  }
}

export const RequiresFeature = (feature: AccountFeature) =>
  applyDecorators(SetMetadata(FEATURE_KEY, feature), UseGuards(RequiresFeatureGuard));
