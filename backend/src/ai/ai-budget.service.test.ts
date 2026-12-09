import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { AiBudgetExceededException } from '../common/exceptions/ai-budget-exceeded.exception';
import { AiBudgetService } from './ai-budget.service';
import type { AiUsageService } from './ai-usage.service';

/** In-memory stand-in for the handful of ioredis commands `AiBudgetService` uses. */
class FakeRedis {
  private readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<'OK'> {
    this.store.set(key, value);
    return 'OK';
  }

  async incrbyfloat(key: string, amount: number): Promise<string> {
    const next = Number(this.store.get(key) ?? '0') + amount;
    this.store.set(key, String(next));
    return String(next);
  }

  async expire(): Promise<number> {
    return 1;
  }
}

describe('AiBudgetService', () => {
  let redis: FakeRedis;
  let usage: { totalCostToday: Mock<(userId: string, product?: string) => Promise<number>> };
  let limit: string | null;
  let service: AiBudgetService;

  beforeEach(() => {
    redis = new FakeRedis();
    usage = {
      totalCostToday: vi
        .fn<(userId: string, product?: string) => Promise<number>>()
        .mockResolvedValue(0),
    };
    limit = '2';
    const dataSource = {
      getRepository: () => ({ findOne: async () => ({ aiDailyCostLimitUsd: limit }) }),
    };
    service = new AiBudgetService(
      redis as never,
      usage as unknown as AiUsageService,
      dataSource as never,
    );
  });

  it('has no cap unless one is set for the account', async () => {
    limit = null;
    usage.totalCostToday.mockResolvedValue(500);
    await expect(service.assertWithinBudget('user-1')).resolves.toBeUndefined();
  });

  it('reconciles from the DB when the Redis key is missing', async () => {
    usage.totalCostToday.mockResolvedValue(1.5);
    const spend = await service.currentSpend('user-1');
    expect(spend).toBe(1.5);
    expect(usage.totalCostToday).toHaveBeenCalledWith('user-1', 'pages');
  });

  it("counts OrngBot's spend apart from OrngPages' (ORNGBOT-PRICING-PLAN BP0.16)", async () => {
    usage.totalCostToday.mockImplementation((_userId: string, product?: string) =>
      Promise.resolve(product === 'bot' ? 3 : 0.5),
    );
    await expect(service.assertWithinBudget('user-1', 'bot')).rejects.toThrow(
      AiBudgetExceededException,
    );
    await expect(service.assertWithinBudget('user-1')).resolves.toBeUndefined();
    await service.addSpend('user-1', 0.25);
    expect(await service.currentSpend('user-1')).toBe(0.75);
    expect(await service.currentSpend('user-1', 'bot')).toBe(3);
  });

  it('does not re-reconcile once the Redis key exists', async () => {
    usage.totalCostToday.mockResolvedValue(1.5);
    await service.currentSpend('user-1');
    await service.currentSpend('user-1');
    expect(usage.totalCostToday).toHaveBeenCalledTimes(1);
  });

  it('allows a call under the daily limit', async () => {
    usage.totalCostToday.mockResolvedValue(1);
    await expect(service.assertWithinBudget('user-1')).resolves.toBeUndefined();
  });

  it('throws AiBudgetExceededException once spend reaches the limit', async () => {
    usage.totalCostToday.mockResolvedValue(2);
    await expect(service.assertWithinBudget('user-1')).rejects.toBeInstanceOf(
      AiBudgetExceededException,
    );
  });

  it('addSpend accumulates on top of the reconciled total', async () => {
    usage.totalCostToday.mockResolvedValue(1);
    await service.addSpend('user-1', 0.5);
    const spend = await service.currentSpend('user-1');
    expect(spend).toBeCloseTo(1.5);
  });

  it('keeps separate counters per user', async () => {
    usage.totalCostToday.mockResolvedValue(0);
    await service.addSpend('user-1', 1);
    await service.addSpend('user-2', 0.2);
    expect(await service.currentSpend('user-1')).toBeCloseTo(1);
    expect(await service.currentSpend('user-2')).toBeCloseTo(0.2);
  });
});
