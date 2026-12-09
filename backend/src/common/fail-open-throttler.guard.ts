import { type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/** B14.4.3: a Redis outage makes `ThrottlerStorageRedisService` throw on every call — without this, that
 * turns into a 500 on every request instead of just skipping the rate limit for as long as Redis is down.
 * Failing open here (rather than standing up a full in-process fallback limiter) accepts a brief window of
 * unenforced rate limits in exchange for the app staying up, which matches every other outage in this
 * codebase choosing availability over strict enforcement (the site file cache, the host resolver's DB
 * fallback). */
@Injectable()
export class FailOpenThrottlerGuard extends ThrottlerGuard {
  private readonly logger = new Logger('throttler');

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      return await super.canActivate(context);
    } catch (error) {
      if (this.isThrottlingException(error)) {
        throw error;
      }
      this.logger.warn(
        'throttler.storage_unavailable, allowing request through (fail-open)',
        error instanceof Error ? error.stack : error,
      );
      return true;
    }
  }

  private isThrottlingException(error: unknown): boolean {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('getStatus' in error) ||
      typeof error.getStatus !== 'function'
    ) {
      return false;
    }
    return error.getStatus() === 429;
  }
}
