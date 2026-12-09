import { describe, expect, it } from 'vitest';
import { redactUrlSecrets } from './logger.module';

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
