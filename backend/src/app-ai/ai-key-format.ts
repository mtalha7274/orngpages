import { createHash, randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** AI-KEYS-PLAN AK2.2: characters kept to tell keys apart (`opk_live_AbCd`). */
export const AI_KEY_PREFIX_CHARS = 13;

export const hashAiKey = (raw: string) => createHash('sha256').update(raw).digest('hex');

/** `opk_live_` in production, `opk_test_` elsewhere, then 32 random letters and digits (unbiased). */
export function newAiKey(live = process.env.APP_ENV === 'prod'): string {
  // 62 * 4 = 248 of 256 byte values map evenly; the rest are drawn again.
  let body = '';
  while (body.length < 32) {
    for (const byte of randomBytes(48)) {
      if (byte < 248 && body.length < 32) body += ALPHABET[byte % 62];
    }
  }
  return `opk_${live ? 'live' : 'test'}_${body}`;
}

/** `YYYY-MM` in UTC: the month a key's counters belong to. */
export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function startOfMonthUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
