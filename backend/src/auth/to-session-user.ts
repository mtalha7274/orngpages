import type { AccountFeature, SessionUser } from '@repo/shared';

interface UserLike {
  id: string;
  email: string;
  name: string | null;
  emailVerifiedAt: Date | null;
  passwordHash?: string | null;
}

/**
 * `features`: what `AccountFeaturesService.of` says the account has (admin features, 2026-12-07). `builderChat`:
 * MCP-FIRST-PLAN MF1.5, the same answer for the AI chat (left out, the session says nothing).
 */
export function toSessionUser(
  user: UserLike,
  features: AccountFeature[],
  builderChat?: boolean,
  terminal = false,
): SessionUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    features,
    hasPassword: user.passwordHash !== null,
    ...(builderChat === undefined ? {} : { builderChat }),
    ...(terminal ? { terminal } : {}),
  };
}
