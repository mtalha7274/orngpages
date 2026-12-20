import { describe, expect, it } from 'vitest';
import { parseSignupSource, SignupRequestSchema } from './index';

describe('the sign-up source', () => {
  it('keeps the UTM tags and the referring domain, trimmed and capped', () => {
    expect(
      parseSignupSource({
        utm_source: ' newsletter ',
        utm_campaign: 'launch',
        referrer_domain: 'News.Example.com',
      }),
    ).toEqual({
      utm_source: 'newsletter',
      utm_campaign: 'launch',
      referrer_domain: 'news.example.com',
    });
  });

  it('is none when empty, malformed or carrying anything else', () => {
    expect(parseSignupSource(undefined)).toBeUndefined();
    expect(parseSignupSource({})).toBeUndefined();
    expect(
      parseSignupSource({ utm_source: undefined, referrer_domain: undefined }),
    ).toBeUndefined();
    expect(parseSignupSource({ utm_source: 'x'.repeat(101) })).toBeUndefined();
    expect(parseSignupSource({ referrer_domain: 'https://example.com/path' })).toBeUndefined();
    expect(parseSignupSource({ utm_source: ['a', 'b'] })).toBeUndefined();
    expect(parseSignupSource({ utm_source: 'ads', email: 'someone@example.com' })).toBeUndefined();
  });

  it('never refuses a sign-up: a malformed source is dropped', () => {
    const signup = { email: 'owner@example.com', password: 'correcthorsebattery' };
    expect(
      SignupRequestSchema.parse({ ...signup, source: { utm_source: 7 } }).source,
    ).toBeUndefined();
    expect(SignupRequestSchema.parse({ ...signup, source: { utm_medium: 'cpc' } }).source).toEqual({
      utm_medium: 'cpc',
    });
  });
});
