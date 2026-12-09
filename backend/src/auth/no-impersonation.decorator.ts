import { SetMetadata } from '@nestjs/common';

export const NO_IMPERSONATION_KEY = 'noImpersonation';

/** ADMIN-PLAN A4.2: routes our team can't use while signed in as an owner ("Open as user"): billing, password,
 * account deletion. `JwtAuthGuard` answers 403 `NOT_WHILE_IMPERSONATING`. */
export const NoImpersonation = () => SetMetadata(NO_IMPERSONATION_KEY, true);
