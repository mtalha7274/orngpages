import { PASSWORD_MIN_LENGTH } from '@repo/shared';

export type PasswordStrength = 'too-short' | 'weak' | 'okay' | 'strong';

const COMMON_PATTERNS = /password|123456|qwerty|letmein|welcome|orngpages/i;

/** A quick, dependency-free hint. The server enforces the real rules (length only). */
export function scorePassword(password: string): PasswordStrength {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return 'too-short';
  }
  if (COMMON_PATTERNS.test(password) || /^(.)\1+$/.test(password)) {
    return 'weak';
  }
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(password),
  ).length;
  if (password.length >= 16 || (password.length >= 12 && variety >= 3)) {
    return 'strong';
  }
  return variety >= 2 ? 'okay' : 'weak';
}
