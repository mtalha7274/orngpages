import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';

/** CODE-EXPORT-PLAN CE1.16: hand saves cost no credits but each one builds and renders the site. */
export const OWNER_SAVES_PER_MINUTE = 20;

/** CE1.16: across all of an account's projects, the agent's own cap (20 chat submits a minute per account). */
export const OWNER_SAVES_PER_ACCOUNT_MINUTE = 20;

/** Which limit a save went over, or null when it may go ahead. */
export type SaveRefusal = 'project' | 'account' | null;

/** Per-project and per-account save limits, and a once-in-a-while gate for audit rows of an admin's reads (CE1.20).
 * Fails open. */
@Injectable()
export class CodeSaveLimiter {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async saveRefusal(projectId: string, accountId: string): Promise<SaveRefusal> {
    const minute = Math.floor(Date.now() / 60_000);
    const projectKey = `code-save:min:${projectId}:${minute}`;
    const accountKey = `code-save:acct:${accountId}:${minute}`;
    try {
      const results = await this.redis
        .multi()
        .incr(projectKey)
        .expire(projectKey, 61)
        .incr(accountKey)
        .expire(accountKey, 61)
        .exec();
      const projectCount = Number(results?.[0]?.[1] ?? 0);
      const accountCount = Number(results?.[2]?.[1] ?? 0);
      if (projectCount > OWNER_SAVES_PER_MINUTE) return 'project';
      if (accountCount > OWNER_SAVES_PER_ACCOUNT_MINUTE) return 'account';
      return null;
    } catch {
      return null;
    }
  }

  /** True the first time in `ttlSeconds` for this key (so a tree refetched 20 times in a run is audited once). */
  async firstIn(key: string, ttlSeconds: number): Promise<boolean> {
    try {
      return (await this.redis.set(`code-audit:${key}`, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
    } catch {
      return true;
    }
  }
}
