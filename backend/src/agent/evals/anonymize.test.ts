import { describe, expect, it } from 'vitest';
import { anonymize } from './anonymize';

describe('anonymize (CHAT-BUILDER-PLAN Y1.5)', () => {
  it('replaces contact details, links, handles, addresses and known names', () => {
    expect(
      anonymize(
        'The support email is "support@pocketmicros.com", call +44 7700 900123 or see https://pocketmicros.com/about. Our insta is @pocketmicros, we are at 221 Baker Street. Pocket Micros rocks',
        { names: ['Pocket Micros'] },
      ),
    ).toBe(
      'The support email is "hello@example.com", call +1 555 0100 or see https://example.com Our insta is @example, we are at 12 Example Road. Example Co rocks',
    );
  });

  it('leaves prices, years and plain words alone', () => {
    const text = 'Weekly cleaning $120/month since 2009, add a pricing page';
    expect(anonymize(text)).toBe(text);
  });

  it('catches a bare domain', () => {
    expect(anonymize('put bluelagoonpools.co.uk in the footer')).toBe(
      'put example.com in the footer',
    );
  });
});
