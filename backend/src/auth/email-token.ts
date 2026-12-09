import { createHash, randomBytes } from 'node:crypto';
import type { Repository } from 'typeorm';
import type { EmailTokenEntity } from '../database/entities';

export type EmailTokenType = 'VERIFY_EMAIL' | 'RESET_PASSWORD';

/** How long a "verify your email" link works. */
export const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;

/** A single-use email link's token: the raw value goes in the link, only its hash is stored. Shared by sign-up and
 * RE-ENGAGEMENT-PLAN RE1's reminder (which needs a fresh link). */
export async function issueEmailToken(
  repository: Repository<EmailTokenEntity>,
  userId: string,
  type: EmailTokenType,
  ttlMs: number,
): Promise<string> {
  const raw = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(raw).digest('hex');
  await repository.save(
    repository.create({ userId, type, tokenHash, expiresAt: new Date(Date.now() + ttlMs) }),
  );
  return raw;
}
