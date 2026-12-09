import { ForbiddenException } from '@nestjs/common';

/** ADMIN-PLAN A3.3: a suspended account can't sign in, refresh or call the API. */
export function assertNotSuspended(user: { suspendedAt: Date | null }): void {
  if (user.suspendedAt) {
    throw new ForbiddenException({
      code: 'ACCOUNT_SUSPENDED',
      message: 'This account is suspended. Contact support if you think this is a mistake.',
    });
  }
}
