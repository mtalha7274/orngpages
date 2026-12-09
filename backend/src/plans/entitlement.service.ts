import { FREE_LIVE_SITES, type PlanId } from '@repo/shared/plans';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { limitsFor } from './plan-limits';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity, SubscriptionEntity } from '../database/entities';

/** B13.4.1: how long a `past_due` subscription still counts as entitled. Also used by the daily lapse sweep
 * (`SubscriptionSyncService`) to decide when grace has actually run out. */
export const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

export interface EntitlementResult {
  allowed: boolean;
  /** Set only while `past_due` and still inside the grace window (B13.4.1) — surfaced to the client via
   * `GET /billing/subscription`'s `graceEndsAt` so it can warn before access actually lapses. */
  graceEndsAt: Date | null;
  /** USAGE-PRICING-PLAN UP0.3: refused because the account is at its fair-use ceiling of live projects (it is
   * subscribed), not because it has no plan. */
  liveLimit?: number;
}

/** What the owner reads at the fair-use ceiling: they're paying, so never "subscribe". */
export function liveLimitMessage(limit: number): string {
  return `You have ${limit} live projects, the fair-use limit on your plan. Take one offline first, or contact us to raise it.`;
}

/** OFFER-PLAN OF1.10: what a Free account reads when its one live project is already live. */
export const FREE_LIMIT_MESSAGE = `Free keeps ${FREE_LIVE_SITES} project live. Take it offline first, or choose a plan to publish more.`;

/**
 * Whether a user's subscription lets them publish (B13.4.1), shared by `EntitlementGuard` (HTTP routes) and
 * `PublishSiteTool` (the chat tool has no HTTP guard to hang this off, so it calls this directly). Pure DB
 * reads — never calls the payment provider, so it works even mid-webhook-lag.
 */
@Injectable()
export class EntitlementService {
  constructor(
    @InjectRepository(SubscriptionEntity)
    private readonly subscriptions: Repository<SubscriptionEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly config: AppConfigService,
  ) {}

  /** `project` decides whether the live-site cap applies: a project that's already `PUBLISHED` (a republish) is
   * already counted, so it's never newly blocked by the cap, only bringing an *additional* site online is. Without a
   * plan (Free, or a plan that ended) the cap is `FREE_LIVE_SITES` (OFFER-PLAN OF1.10); `allowed: false` with no
   * `liveLimit` then means "choose a plan". */
  async canPublish(
    userId: string,
    project: Pick<ProjectEntity, 'status'>,
  ): Promise<EntitlementResult> {
    const billing = this.config.get('billing');
    if (!billing.BILLING_ENABLED) {
      return { allowed: true, graceEndsAt: null };
    }

    const subscription = await this.subscriptions.findOne({ where: { userId, product: 'pages' } });
    const statusResult = this.evaluateStatus(subscription);
    if (project.status === 'PUBLISHED') {
      return { allowed: true, graceEndsAt: statusResult.graceEndsAt };
    }

    const publishedCount = await this.projects.count({ where: { userId, status: 'PUBLISHED' } });
    if (!statusResult.allowed) {
      return { allowed: publishedCount < FREE_LIVE_SITES, graceEndsAt: null };
    }
    // USAGE-PRICING-PLAN UP0.3: no project count on the pages, only a fair-use ceiling against abuse.
    const liveLimit = limitsFor(subscription!).liveSites;
    if (publishedCount >= liveLimit) {
      return { allowed: false, graceEndsAt: null, liveLimit };
    }
    return statusResult;
  }

  /** `entitled` for `GET /billing/subscription` (B13.2.3) — the subscription-status half of `canPublish`,
   * without the per-project site cap (that's a publish-time gate, not a general "are they paying" flag). */
  async isEntitled(userId: string): Promise<EntitlementResult> {
    const billing = this.config.get('billing');
    if (!billing.BILLING_ENABLED) {
      return { allowed: true, graceEndsAt: null };
    }
    const subscription = await this.subscriptions.findOne({ where: { userId, product: 'pages' } });
    return this.evaluateStatus(subscription);
  }

  /**
   * DYNAMIC-SITES-PLAN §21: the plan whose limits apply now (record limits, Pro-only stores), or null without an active
   * one. With billing off (development) everyone is on Pro.
   */
  async currentPlan(userId: string): Promise<PlanId | null> {
    if (!this.config.get('billing').BILLING_ENABLED) {
      return 'pro';
    }
    const subscription = await this.subscriptions.findOne({ where: { userId, product: 'pages' } });
    return this.evaluateStatus(subscription).allowed ? subscription!.plan : null;
  }

  private evaluateStatus(subscription: SubscriptionEntity | null): EntitlementResult {
    return evaluateSubscription(subscription);
  }
}

/** Whether a subscription row counts as entitled now. Also used where only a few of its columns can be read (the
 * store, DYNAMIC-SITES-PLAN DY3.12, on the app role). */
export function evaluateSubscription(
  subscription: Pick<SubscriptionEntity, 'status' | 'endsAt' | 'pastDueSince'> | null,
): EntitlementResult {
  if (!subscription) {
    return { allowed: false, graceEndsAt: null };
  }
  // ADMIN-PLAN A3.4: a free plan stops at its end date even before the daily sweep marks it ended.
  if (subscription.endsAt && subscription.endsAt.getTime() <= Date.now()) {
    return { allowed: false, graceEndsAt: null };
  }
  if (subscription.status === 'active' || subscription.status === 'trialing') {
    return { allowed: true, graceEndsAt: null };
  }
  if (subscription.status === 'past_due' && subscription.pastDueSince) {
    const graceEndsAt = new Date(subscription.pastDueSince.getTime() + GRACE_PERIOD_MS);
    return { allowed: graceEndsAt.getTime() > Date.now(), graceEndsAt };
  }
  return { allowed: false, graceEndsAt: null };
}
