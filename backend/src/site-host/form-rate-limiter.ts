import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { rateLimitKey } from '../common/rate-limit-key';
import { REDIS_CLIENT } from '../redis/redis.module';

const PER_MINUTE_LIMIT = 5;
const PER_DAY_LIMIT = 30;

/** 5/min and 30/day per visitor network and project (B11.1.4; IPv6 by its /64, SECURITY-FIXES-PLAN SF6.3). */
@Injectable()
export class FormRateLimiter {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async isAllowed(projectId: string, address: string): Promise<boolean> {
    const ip = rateLimitKey(address);
    const [minuteCount, dayCount] = await Promise.all([
      this.incrementAndExpire(`form-rate:min:${projectId}:${ip}`, 60),
      this.incrementAndExpire(`form-rate:day:${projectId}:${ip}`, 24 * 60 * 60),
    ]);
    return minuteCount <= PER_MINUTE_LIMIT && dayCount <= PER_DAY_LIMIT;
  }

  private async incrementAndExpire(key: string, ttlSeconds: number): Promise<number> {
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, ttlSeconds);
    }
    return count;
  }
}
