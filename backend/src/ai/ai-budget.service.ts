import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import { AiBudgetExceededException } from '../common/exceptions/ai-budget-exceeded.exception';
import { UserEntity } from '../database/entities';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AiUsageService } from './ai-usage.service';

/** BP0.16: which product's spend a counter holds. */
export type BudgetProduct = 'pages' | 'bot' | 'app';

/** One day past midnight, so a counter set late in the day still expires cleanly rather than lingering. */
const KEY_TTL_SECONDS = 25 * 60 * 60;

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10).replaceAll('-', '');
}

function nextUtcMidnight(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** B7.3.2: a Redis-backed daily cost counter per user, reconciled from `AiUsage` (the DB) when the Redis key
 * is missing (a fresh day, or a flushed cache) — so a Redis outage never silently lifts the cap.
 *
 * ADMIN-PLAN A3.6: there's no cap by default (credits already limit spend); our team sets one per account
 * (`users.aiDailyCostLimitUsd`). The counter always runs, for the admin's usage numbers. */
@Injectable()
export class AiBudgetService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly usage: AiUsageService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** ORNGBOT-PRICING-PLAN BP0.16: each product counts its own spend against the cap, so a busy bot can't stop the
   * owner building and the other way round. OrngPages' key is unchanged. */
  private key(userId: string, product: BudgetProduct = 'pages'): string {
    return product === 'pages'
      ? `ai:cost:${userId}:${dayKey(new Date())}`
      : `ai:cost:${product}:${userId}:${dayKey(new Date())}`;
  }

  /** `cap`: a product's own limit on top of the account's (AI-KEYS-PLAN AK5.4); the lower one counts. */
  async assertWithinBudget(
    userId: string,
    product: BudgetProduct = 'pages',
    cap?: number,
  ): Promise<void> {
    const own = await this.limitFor(userId);
    const limit = cap === undefined ? own : own === null ? cap : Math.min(own, cap);
    if (limit === null) {
      return;
    }
    const spent = await this.currentSpend(userId, product);
    if (spent >= limit) {
      throw new AiBudgetExceededException(nextUtcMidnight());
    }
  }

  /** The account's daily cap in USD, or null for none. */
  async limitFor(userId: string): Promise<number | null> {
    const user = await this.dataSource.getRepository(UserEntity).findOne({
      where: { id: userId },
      select: { id: true, aiDailyCostLimitUsd: true },
    });
    return user?.aiDailyCostLimitUsd == null ? null : Number(user.aiDailyCostLimitUsd);
  }

  /** ADMIN-PLAN A3.6: starts today's counter over at zero (what's already been spent today stops counting). */
  async resetToday(userId: string): Promise<void> {
    await this.redis.set(this.key(userId, 'pages'), '0', 'EX', KEY_TTL_SECONDS);
    await this.redis.set(this.key(userId, 'bot'), '0', 'EX', KEY_TTL_SECONDS);
    await this.redis.set(this.key(userId, 'app'), '0', 'EX', KEY_TTL_SECONDS);
  }

  async currentSpend(userId: string, product: BudgetProduct = 'pages'): Promise<number> {
    const key = this.key(userId, product);
    const cached = await this.redis.get(key);
    if (cached !== null) {
      return Number(cached);
    }
    const reconciled = await this.usage.totalCostToday(userId, product);
    await this.redis.set(key, String(reconciled), 'EX', KEY_TTL_SECONDS);
    return reconciled;
  }

  /** Call after `AiUsageService.record()` so the next `assertWithinBudget` sees this call's cost. */
  async addSpend(userId: string, costUsd: number, product: BudgetProduct = 'pages'): Promise<void> {
    // Ensures the key exists (and is reconciled) before the increment — `INCRBYFLOAT` on a missing key would
    // otherwise start a fresh counter at just this call's cost, silently forgetting everything reconciled.
    await this.currentSpend(userId, product);
    const key = this.key(userId, product);
    await this.redis.incrbyfloat(key, costUsd);
    await this.redis.expire(key, KEY_TTL_SECONDS);
  }
}
