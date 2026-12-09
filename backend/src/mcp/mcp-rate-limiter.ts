import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';

/** MCP-SERVER-PLAN 6.2: fixed-window counters in Redis. Fails open, like the other limiters. */
@Injectable()
export class McpRateLimiter {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Counts one hit on `key`; the seconds to wait when it's over `limit` in this window, else 0. */
  async hit(key: string, limit: number, windowSeconds: number): Promise<number> {
    const window = Math.floor(Date.now() / 1000 / windowSeconds);
    const redisKey = `mcp:rl:${key}:${window}`;
    try {
      const [[, count]] = (await this.redis
        .multi()
        .incr(redisKey)
        .expire(redisKey, windowSeconds + 1)
        .exec()) as [[unknown, number]];
      if (count <= limit) return 0;
      return Math.max(1, (window + 1) * windowSeconds - Math.floor(Date.now() / 1000));
    } catch {
      return 0;
    }
  }
}
