import { describe, expect, it } from 'vitest';
import { isReturnPathFor } from './index';

describe('isReturnPathFor (ORNGBOT-AUTH-PLAN BS2.6)', () => {
  it('lets OrngBot return to Billing and its old Plans and Credits addresses', () => {
    expect(isReturnPathFor('bot', '/billing')).toBe(true);
    expect(isReturnPathFor('bot', '/plans')).toBe(true);
    expect(isReturnPathFor('bot', '/credits')).toBe(true);
    expect(isReturnPathFor('pages', '/billing')).toBe(false);
    expect(isReturnPathFor('bot', '//evil.example/billing')).toBe(false);
  });
});
