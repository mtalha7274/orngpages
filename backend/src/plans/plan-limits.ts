import { LEGACY_MONTHLY_CREDITS, PLAN_LIMITS, type PlanLimits } from '@repo/shared/plans';
import type { SubscriptionEntity } from '../database/entities';

/** The plan's numbers for this subscription; Custom and free (manual, ADMIN-PLAN A3.4) plans read their agreed ones
 * from the row. A legacy subscription (UP0.7) keeps its old monthly credits; the fair-use ceiling is today's. */
export function limitsFor(
  subscription: Pick<SubscriptionEntity, 'plan' | 'customLiveSites' | 'customMonthlyCredits'> &
    Partial<Pick<SubscriptionEntity, 'source' | 'legacyPricing'>>,
): PlanLimits {
  const plan = PLAN_LIMITS[subscription.plan] ?? PLAN_LIMITS.starter;
  const monthlyCredits =
    (subscription.legacyPricing ? LEGACY_MONTHLY_CREDITS[subscription.plan] : undefined) ??
    plan.monthlyCredits;
  if (subscription.plan !== 'custom' && subscription.source !== 'manual') {
    return { liveSites: plan.liveSites, monthlyCredits };
  }
  return {
    liveSites: subscription.customLiveSites ?? plan.liveSites,
    monthlyCredits: subscription.customMonthlyCredits ?? monthlyCredits,
  };
}
