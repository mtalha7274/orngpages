import { describe, expect, it } from 'vitest';
import { computeNextCheckAt } from './schedule';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

describe('computeNextCheckAt (B12.4.5)', () => {
  it('checks every minute for the first 15 minutes', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date(createdAt.getTime() + 5 * MINUTE_MS);
    const next = computeNextCheckAt({ createdAt, status: 'PENDING_DNS' }, now);
    expect(next?.getTime()).toBe(now.getTime() + MINUTE_MS);
  });

  it('checks every 5 minutes between 15 minutes and 2 hours', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date(createdAt.getTime() + HOUR_MS);
    const next = computeNextCheckAt({ createdAt, status: 'PARTIAL' }, now);
    expect(next?.getTime()).toBe(now.getTime() + 5 * MINUTE_MS);
  });

  it('checks every 30 minutes between 2 and 72 hours', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date(createdAt.getTime() + 10 * HOUR_MS);
    const next = computeNextCheckAt({ createdAt, status: 'PARTIAL' }, now);
    expect(next?.getTime()).toBe(now.getTime() + 30 * MINUTE_MS);
  });

  it('goes stale (null) past 72 hours', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date(createdAt.getTime() + 73 * HOUR_MS);
    expect(computeNextCheckAt({ createdAt, status: 'PARTIAL' }, now)).toBeNull();
  });

  it('rechecks every 6 hours once connected, regardless of age', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const now = new Date(createdAt.getTime() + 200 * HOUR_MS);
    const next = computeNextCheckAt({ createdAt, status: 'CONNECTED' }, now);
    expect(next?.getTime()).toBe(now.getTime() + 6 * HOUR_MS);
  });
});
