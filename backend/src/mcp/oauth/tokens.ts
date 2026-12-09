import { createHash, randomBytes } from 'node:crypto';

/** MCP-SERVER-PLAN 4.2: prefixes so secret scanners know them and they can't be mistaken for our session JWTs. */
export const TOKEN_PREFIX = { access: 'opm_at_', refresh: 'opm_rt_', code: 'opm_ac_' } as const;
export type TokenKind = keyof typeof TOKEN_PREFIX;

/** Access tokens live an hour, refresh tokens 30 days (rotated on every use), codes a minute. */
export const TOKEN_TTL_MS = {
  access: 60 * 60_000,
  refresh: 30 * 86_400_000,
  code: 60_000,
} as const;

/** A new random token (32 bytes, base64url) with its kind's prefix. The raw value is shown once and never stored. */
export function newToken(kind: TokenKind): string {
  return `${TOKEN_PREFIX[kind]}${randomBytes(32).toString('base64url')}`;
}

/** What's stored and looked up: the SHA-256 of the raw token. */
export function hashToken(raw: string): Buffer {
  return createHash('sha256').update(raw, 'utf8').digest();
}

/** A raw token of this kind, by shape only (cheap to refuse junk before a lookup). */
export function looksLike(raw: unknown, kind: TokenKind): raw is string {
  return (
    typeof raw === 'string' &&
    raw.startsWith(TOKEN_PREFIX[kind]) &&
    /^[A-Za-z0-9_-]{43}$/.test(raw.slice(TOKEN_PREFIX[kind].length))
  );
}
