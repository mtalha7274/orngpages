import { createHash, timingSafeEqual } from 'node:crypto';

/** RFC 7636 §4.1: 43 to 128 unreserved characters. */
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
/** An S256 challenge: 32 bytes of SHA-256 in base64url without padding, 43 characters. */
const CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

/** MCP-SERVER-PLAN 4.2: only S256 (OAuth 2.1); `plain` and a missing method are refused at the authorize step. */
export function isValidChallenge(challenge: unknown, method: unknown): challenge is string {
  return method === 'S256' && typeof challenge === 'string' && CHALLENGE_RE.test(challenge);
}

/** Whether `verifier` is the one the client hashed into `challenge` (constant time). */
export function verifyPkce(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) {
    return false;
  }
  const expected = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
