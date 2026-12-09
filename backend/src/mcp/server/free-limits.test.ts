import { describe, expect, it, vi } from 'vitest';
import type { McpRateLimiter } from '../mcp-rate-limiter';
import {
  assertBrowserCheckAllowed,
  assertFreeCallAllowed,
  assertSaveAllowed,
  FREE_BROWSER_CHECKS_PER_HOUR,
  FREE_CALLS,
  resetsIn,
  SAVES_PER_HOUR,
} from './free-limits';
import { McpToolError } from './mcp-error';

/** A limiter that answers `wait` seconds, and remembers what it was asked. */
function limiter(wait = 0) {
  const hit = vi.fn<(key: string, limit: number, windowSeconds: number) => Promise<number>>(
    async () => wait,
  );
  return { limiter: { hit } as unknown as McpRateLimiter, hit };
}

describe('Free builds through its own AI (MCP-FIRST-PLAN MF8.2)', () => {
  it('counts saves per account an hour: 300 on Free, 2,000 on a paid plan', async () => {
    const free = limiter();
    await assertSaveAllowed(free.limiter, 'u1', null);
    expect(free.hit).toHaveBeenCalledWith('saves:h:u:u1', SAVES_PER_HOUR.free, 3600);
    const paid = limiter();
    await assertSaveAllowed(paid.limiter, 'u1', 'starter');
    expect(paid.hit).toHaveBeenCalledWith('saves:h:u:u1', SAVES_PER_HOUR.paid, 3600);
    expect([SAVES_PER_HOUR.free, SAVES_PER_HOUR.paid]).toEqual([300, 2000]);
  });

  it('says when it opens again and that paid plans get more', async () => {
    const error = (await assertSaveAllowed(limiter(600).limiter, 'u1', null).catch(
      (caught: unknown) => caught,
    )) as McpToolError;
    expect(error).toBeInstanceOf(McpToolError);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.message).toBe(
      'Free accounts can save 300 changes an hour. It opens again in 10 minutes.',
    );
    expect(error.hint).toBe('Tell the owner. Paid plans have a higher limit (2,000 an hour).');
    expect(error.details).toEqual({ retryAfterSeconds: 600 });
  });

  it('limits screenshots and app tests together on Free only', async () => {
    const paid = limiter(999);
    await expect(assertBrowserCheckAllowed(paid.limiter, 'u1', 'pro')).resolves.toBeUndefined();
    expect(paid.hit).not.toHaveBeenCalled();
    const free = limiter();
    await assertBrowserCheckAllowed(free.limiter, 'u1', null);
    expect(free.hit).toHaveBeenCalledWith('browser:h:u:u1', FREE_BROWSER_CHECKS_PER_HOUR, 3600);
    const over = (await assertBrowserCheckAllowed(limiter(30).limiter, 'u1', null).catch(
      (caught: unknown) => caught,
    )) as McpToolError;
    expect([over.code, over.message]).toEqual([
      'RATE_LIMITED',
      'Free accounts get 30 screenshots and app tests an hour. It opens again in a minute.',
    ]);
  });

  it('words the wait in minutes', () => {
    expect([resetsIn(1), resetsIn(60), resetsIn(61), resetsIn(3599)]).toEqual([
      'in a minute',
      'in a minute',
      'in 2 minutes',
      'in 60 minutes',
    ]);
    expect(resetsIn(5 * 3600)).toBe('in 5 hours');
  });
});

describe('Free accounts: every call from their AI, an hour and a day (you, 2026-12-07)', () => {
  it('counts each call against the hour (300) and the day (1,000); paid plans are not counted', async () => {
    expect(FREE_CALLS).toEqual({ perHour: 300, perDay: 1000 });
    const free = limiter();
    await assertFreeCallAllowed(free.limiter, 'u1', null);
    expect(free.hit).toHaveBeenCalledWith('calls:h:u:u1', 300, 3600);
    expect(free.hit).toHaveBeenCalledWith('calls:d:u:u1', 1000, 86_400);
    const paid = limiter(999);
    await expect(assertFreeCallAllowed(paid.limiter, 'u1', 'starter')).resolves.toBeUndefined();
    expect(paid.hit).not.toHaveBeenCalled();
  });

  it('once used up: when it opens again, with no upgrade pitch (MC14.4)', async () => {
    const hourly = {
      hit: vi.fn<(key: string) => Promise<number>>(async (key) =>
        key.startsWith('calls:h') ? 900 : 0,
      ),
    };
    const error = (await assertFreeCallAllowed(
      hourly as unknown as McpRateLimiter,
      'u1',
      null,
    ).catch((caught: unknown) => caught)) as McpToolError;
    expect([error.code, error.message]).toEqual([
      'RATE_LIMITED',
      'Free accounts can make 300 requests an hour. It opens again in 15 minutes.',
    ]);
    expect(error.hint).toBe(
      'Tell the owner: their Free plan has used its requests for now. Paid plans have no such limit.',
    );
    expect(error.hint).not.toMatch(/upgrad|billing|top up/i);
    expect(error.details).toEqual({ retryAfterSeconds: 900 });

    const daily = {
      hit: vi.fn<(key: string) => Promise<number>>(async (key) =>
        key.startsWith('calls:d') ? 4 * 3600 : 0,
      ),
    };
    const dayError = (await assertFreeCallAllowed(
      daily as unknown as McpRateLimiter,
      'u1',
      null,
    ).catch((caught: unknown) => caught)) as McpToolError;
    expect(dayError.message).toBe(
      'Free accounts can make 1,000 requests a day. It opens again in 4 hours.',
    );
  });
});
