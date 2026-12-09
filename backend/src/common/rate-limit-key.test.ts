import { describe, expect, it } from 'vitest';
import { rateLimitKey } from './rate-limit-key';

describe('rateLimitKey (SF6.3)', () => {
  it('keeps IPv4 addresses as they are', () => {
    expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7');
  });

  it('counts IPv4-mapped IPv6 as the IPv4 address', () => {
    expect(rateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitKey('::FFFF:203.0.113.7')).toBe('203.0.113.7');
  });

  it('groups IPv6 addresses by their /64', () => {
    const a = rateLimitKey('2001:db8:85a3:12::1');
    expect(a).toBe('2001:db8:85a3:12::/64');
    expect(rateLimitKey('2001:0db8:85a3:0012:ffff:abcd:1:2')).toBe(a);
    expect(rateLimitKey('2001:db8:85a3:13::1')).not.toBe(a);
  });

  it('returns anything else as given', () => {
    expect(rateLimitKey('unknown')).toBe('unknown');
    expect(rateLimitKey(null)).toBe('');
  });
});
