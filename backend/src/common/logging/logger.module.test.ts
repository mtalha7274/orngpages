import { describe, expect, it } from 'vitest';
import { redactRequest, redactUrlSecrets } from './logger.module';

describe('redactUrlSecrets', () => {
  it.each([
    ['/_api/v1/auth/verify?token=abc123', '/_api/v1/auth/verify?token=[redacted]'],
    ['/order?o=ord_1&t=abc123', '/order?o=ord_1&t=[redacted]'],
    ['/_api/v1/store/orders/ord_1?t=abc123', '/_api/v1/store/orders/ord_1?t=[redacted]'],
    ['/checkout?released=ord_1&t=abc123#top', '/checkout?released=ord_1&t=[redacted]#top'],
    ['/api/v1/project-transfers/abc123/accept', '/api/v1/project-transfers/[redacted]/accept'],
  ])('hides the token in %s', (url, expected) => {
    expect(redactUrlSecrets(url)).toBe(expected);
  });

  it('leaves other parameters alone', () => {
    expect(redactUrlSecrets('/search?cat=1&at=2&tab=3')).toBe('/search?cat=1&at=2&tab=3');
  });
});

describe('redactRequest', () => {
  const callback = 'http://localhost:5180/connect/supabase/callback?code=abc123&state=xyz';

  it('hides a sign-in code in the address and in the page the call came from', () => {
    const logged = redactRequest({
      url: '/api/v1/auth/google/callback?code=abc123&state=xyz',
      query: { code: 'abc123' },
      headers: { host: 'localhost', referer: callback },
    });
    expect(JSON.stringify(logged)).not.toMatch(/abc123|xyz/);
    expect(logged).toMatchObject({
      url: '/api/v1/auth/google/callback?code=[redacted]&state=[redacted]',
      headers: { host: 'localhost' },
    });
  });

  it('leaves an ordinary request as it is', () => {
    const request = { url: '/api/v1/projects?page=2', headers: { referer: 'https://a.example/' } };
    expect(redactRequest(request)).toEqual(request);
  });
});
