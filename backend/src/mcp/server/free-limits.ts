import type { PlanId } from '@repo/shared/plans';
import { FREE_BROWSER_CHECKS_PER_HOUR, FREE_CALLS, SAVES_PER_HOUR } from '@repo/shared/mcp';
import type { McpRateLimiter } from '../mcp-rate-limiter';
import { McpToolError } from './mcp-error';

// MF8.2: the limits live in the shared package, so the pricing page shows the same numbers.
export { FREE_BROWSER_CHECKS_PER_HOUR, FREE_CALLS, SAVES_PER_HOUR };

const HOUR = 3_600;
const DAY = 86_400;

/** "in 12 minutes", "in a minute", "in 5 hours": when the window opens again. */
export function resetsIn(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  if (minutes <= 1) return 'in a minute';
  if (minutes < 120) return `in ${minutes} minutes`;
  return `in ${Math.ceil(minutes / 60)} hours`;
}

/** MF8.2: counts one save; refused with when it resets once the account's hour is used up. */
export async function assertSaveAllowed(
  limiter: McpRateLimiter,
  userId: string,
  plan: PlanId | null,
): Promise<void> {
  const limit = plan === null ? SAVES_PER_HOUR.free : SAVES_PER_HOUR.paid;
  const wait = await limiter.hit(`saves:h:u:${userId}`, limit, HOUR);
  if (wait === 0) return;
  throw new McpToolError(
    'RATE_LIMITED',
    plan === null
      ? `Free accounts can save ${SAVES_PER_HOUR.free} changes an hour. It opens again ${resetsIn(wait)}.`
      : `This account saved ${SAVES_PER_HOUR.paid.toLocaleString('en-US')} changes this hour. It opens again ${resetsIn(wait)}.`,
    plan === null
      ? `Tell the owner. Paid plans have a higher limit (${SAVES_PER_HOUR.paid.toLocaleString('en-US')} an hour).`
      : 'Wait, or tell the owner.',
    { retryAfterSeconds: wait },
  );
}

/** MF8.2: on Free, counts one screenshot or app test; refused with when it resets past the hour's allowance. */
export async function assertBrowserCheckAllowed(
  limiter: McpRateLimiter,
  userId: string,
  plan: PlanId | null,
): Promise<void> {
  if (plan !== null) return;
  const wait = await limiter.hit(`browser:h:u:${userId}`, FREE_BROWSER_CHECKS_PER_HOUR, HOUR);
  if (wait === 0) return;
  throw new McpToolError(
    'RATE_LIMITED',
    `Free accounts get ${FREE_BROWSER_CHECKS_PER_HOUR} screenshots and app tests an hour. It opens again ${resetsIn(wait)}.`,
    'Tell the owner. Paid plans have a higher limit. run_check works meanwhile.',
    { retryAfterSeconds: wait },
  );
}

/**
 * You, 2026-12-07: on Free, counts one tool call against the account's hour and day; refused, with when it opens
 * again, once either is used up. Paid plans aren't counted. MC14.4: the hint states the limit, never an upgrade or
 * Billing (ChatGPT's directory rejects promoting upgrades).
 */
export async function assertFreeCallAllowed(
  limiter: McpRateLimiter,
  userId: string,
  plan: PlanId | null,
): Promise<void> {
  if (plan !== null) return;
  const [hour, day] = await Promise.all([
    limiter.hit(`calls:h:u:${userId}`, FREE_CALLS.perHour, HOUR),
    limiter.hit(`calls:d:u:${userId}`, FREE_CALLS.perDay, DAY),
  ]);
  if (hour === 0 && day === 0) return;
  const daily = day > 0;
  const wait = Math.max(hour, day);
  throw new McpToolError(
    'RATE_LIMITED',
    daily
      ? `Free accounts can make ${FREE_CALLS.perDay.toLocaleString('en-US')} requests a day. It opens again ${resetsIn(wait)}.`
      : `Free accounts can make ${FREE_CALLS.perHour} requests an hour. It opens again ${resetsIn(wait)}.`,
    'Tell the owner: their Free plan has used its requests for now. Paid plans have no such limit.',
    { retryAfterSeconds: wait },
  );
}
