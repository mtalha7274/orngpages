import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureException, initSentry } from './sentry';

describe('initSentry / captureException (B14.2.1)', () => {
  const originalDsn = process.env.SENTRY_DSN;

  afterEach(() => {
    if (originalDsn === undefined) {
      delete process.env.SENTRY_DSN;
    } else {
      process.env.SENTRY_DSN = originalDsn;
    }
  });

  beforeEach(() => {
    delete process.env.SENTRY_DSN;
  });

  it('is a safe no-op without SENTRY_DSN configured', () => {
    initSentry('api');
    expect(() => captureException(new Error('boom'))).not.toThrow();
  });
});
