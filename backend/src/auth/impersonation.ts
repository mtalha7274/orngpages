import { createHash } from 'node:crypto';

/** ADMIN-PLAN A4.1: what an "Open as user" link's one-time token stands for, kept in Redis until it's used. */
export interface ImpersonationGrant {
  userId: string;
  /** The `admin_actions` row that started it. */
  impersonationId: string;
  reason: string;
  expiresAt: string;
}

/** A link must be opened within this long. */
export const IMPERSONATION_LINK_TTL_SECONDS = 120;

export function impersonationKey(rawToken: string): string {
  return `admin:impersonate:${createHash('sha256').update(rawToken).digest('hex')}`;
}
