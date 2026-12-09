import { describe, expect, it } from 'vitest';
import { parseRetryAfter } from '@/lib/api/errors';
import { scorePassword } from './password-strength';

describe('scorePassword', () => {
  it.each([
    ['short', 'too-short'],
    ['aaaaaaaaaaaa', 'weak'],
    ['password1234', 'weak'],
    ['lowercaseonly', 'weak'],
    ['pool2026season', 'okay'],
    ['Pool-Season-2026', 'strong'],
    ['a long lowercase passphrase', 'strong'],
  ] as const)('%s → %s', (password, expected) => {
    expect(scorePassword(password)).toBe(expected);
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and HTTP dates', () => {
    expect(parseRetryAfter('12')).toBe(12);
    expect(
      parseRetryAfter('Sun, 13 Sep 2026 10:00:30 GMT', Date.parse('Sun, 13 Sep 2026 10:00:00 GMT')),
    ).toBe(30);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});
