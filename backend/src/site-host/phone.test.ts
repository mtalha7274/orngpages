import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone';

describe('normalizePhone (B11.1.3)', () => {
  it('normalizes a national-format US number to E.164 using the site country', () => {
    expect(normalizePhone('(212) 555-0100', 'US')).toBe('+12125550100');
  });

  it('accepts an already-E.164 number regardless of the default country', () => {
    expect(normalizePhone('+442071838750', 'US')).toBe('+442071838750');
  });

  it('returns null for an empty string', () => {
    expect(normalizePhone('', 'US')).toBeNull();
  });

  it('returns null for an unparseable number rather than throwing', () => {
    expect(normalizePhone('not a phone number', 'US')).toBeNull();
  });

  it('returns null for a fake reserved area code', () => {
    expect(normalizePhone('5551234567', 'US')).toBeNull();
  });
});
