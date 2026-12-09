import { PLAN_LIMITS } from '@repo/shared/plans';
import { describe, expect, it, vi } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import type { ProjectEntity, SubscriptionEntity } from '../database/entities';
import { EntitlementService } from './entitlement.service';

const BILLING_ENV = {
  BILLING_ENABLED: 'true',
  PADDLE_API_KEY: 'key',
  PADDLE_WEBHOOK_SECRET: 'whsec-test',
  PADDLE_PRICE_STARTER_MONTHLY: '11',
  MAX_PUBLISHED_SITES_PER_SUBSCRIPTION: '1',
};

function serviceWith(
  subscription: Partial<SubscriptionEntity> | null,
  publishedCount = 0,
  configEnv: Record<string, string> = BILLING_ENV,
): EntitlementService {
  const subscriptions = {
    findOne: vi
      .fn<() => Promise<Partial<SubscriptionEntity> | null>>()
      .mockResolvedValue(subscription),
  };
  const projects = { count: vi.fn<() => Promise<number>>().mockResolvedValue(publishedCount) };
  const config = new AppConfigService(configEnv);
  return new EntitlementService(subscriptions as never, projects as never, config);
}

const DRAFT: Pick<ProjectEntity, 'status'> = { status: 'DRAFT' };
const PUBLISHED: Pick<ProjectEntity, 'status'> = { status: 'PUBLISHED' };

describe('EntitlementService.canPublish (B13.4.1)', () => {
  it('always allows when BILLING_ENABLED=false', async () => {
    const service = serviceWith(null, 0, { ...BILLING_ENV, BILLING_ENABLED: 'false' });
    const result = await service.canPublish('user-1', DRAFT);
    expect(result).toEqual({ allowed: true, graceEndsAt: null });
  });

  // OFFER-PLAN OF1.10: Free keeps one project live.
  it('lets an account with no plan publish one project, and no second one', async () => {
    expect((await serviceWith(null).canPublish('user-1', DRAFT)).allowed).toBe(true);
    const second = await serviceWith(null, 1).canPublish('user-1', DRAFT);
    expect(second).toEqual({ allowed: false, graceEndsAt: null });
  });

  it('lets a Free account republish its live project', async () => {
    expect((await serviceWith(null, 1).canPublish('user-1', PUBLISHED)).allowed).toBe(true);
  });

  it.each(['active', 'trialing'])('allows a(n) %s subscription', async (status) => {
    const service = serviceWith({ status });
    const result = await service.canPublish('user-1', DRAFT);
    expect(result.allowed).toBe(true);
  });

  it('treats a canceled subscription as Free', async () => {
    const service = serviceWith({ status: 'canceled' }, 1);
    const result = await service.canPublish('user-1', DRAFT);
    expect(result.allowed).toBe(false);
  });

  it('allows past_due within the 7-day grace window and reports graceEndsAt', async () => {
    const pastDueSince = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const service = serviceWith({ status: 'past_due', pastDueSince });
    const result = await service.canPublish('user-1', DRAFT);
    expect(result.allowed).toBe(true);
    expect(result.graceEndsAt?.getTime()).toBe(pastDueSince.getTime() + 7 * 24 * 60 * 60 * 1000);
  });

  it('denies past_due once the 7-day grace window has expired', async () => {
    const pastDueSince = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const service = serviceWith({ status: 'past_due', pastDueSince }, 1);
    const result = await service.canPublish('user-1', DRAFT);
    expect(result.allowed).toBe(false);
  });

  // USAGE-PRICING-PLAN UP0.3: no project count on the pages, only a fair-use ceiling; refused with its own reason.
  it('allows many live projects, and blocks a new one only at the fair-use ceiling', async () => {
    const ceiling = PLAN_LIMITS.starter.liveSites;
    expect(
      (await serviceWith({ status: 'active' }, ceiling - 1).canPublish('user-1', DRAFT)).allowed,
    ).toBe(true);
    const result = await serviceWith({ status: 'active' }, ceiling).canPublish('user-1', DRAFT);
    expect(result).toMatchObject({ allowed: false, liveLimit: ceiling });
  });

  it('never blocks republishing/rolling back a project that is already PUBLISHED', async () => {
    const service = serviceWith({ status: 'active' }, 1);
    const result = await service.canPublish('user-1', PUBLISHED);
    expect(result.allowed).toBe(true);
  });
});

describe('EntitlementService.isEntitled (B13.2.3)', () => {
  it('mirrors canPublish minus the per-project site cap', async () => {
    const service = serviceWith({ status: 'active' }, 999);
    const result = await service.isEntitled('user-1');
    expect(result.allowed).toBe(true);
  });
});
