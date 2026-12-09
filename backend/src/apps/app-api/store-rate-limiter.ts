import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';

/** Per window, as [seconds, most allowed]. */
const LIMITS = {
  /** Orders from one visitor: a person orders a few times, not dozens. */
  orderPerIp: [
    [60, 5],
    [24 * 60 * 60, 20],
  ],
  /** Orders on one site: stops a flood from draining stock or the owner's inbox. */
  orderPerSite: [[60 * 60, 120]],
  /** Confirmation emails to one address from one site (custom domains): the store can't be used to spam someone. */
  emailPerRecipient: [[24 * 60 * 60, 5]],
  /** Quotes, order pages and confirmations: cheap, but not unlimited. */
  readPerIp: [[60, 120]],
  /** DY4.6: webhooks into one site (Stripe retries and bursts stay far below this). */
  webhookPerSite: [[60, 300]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>;

export type StoreLimit = keyof typeof LIMITS;

/** DYNAMIC-SITES-PLAN DY3.5: Redis counters for the store's public API, like `FormRateLimiter` for lead forms. */
@Injectable()
export class StoreRateLimiter {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Counts one more and says whether it's still inside every window. */
  async allow(limit: StoreLimit, ...parts: string[]): Promise<boolean> {
    const subject = createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32);
    const counts = await Promise.all(
      LIMITS[limit].map(async ([seconds, max]) => {
        const key = `store-rate:${limit}:${seconds}:${subject}`;
        const count = await this.redis.incr(key);
        if (count === 1) {
          await this.redis.expire(key, seconds);
        }
        return count <= max;
      }),
    );
    return counts.every(Boolean);
  }
}
