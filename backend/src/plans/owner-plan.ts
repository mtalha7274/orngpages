import { maxProjects, type PlanId, PlanIdSchema } from '@repo/shared/plans';
import type { AppConfigService } from '../config/app-config.service';
import type { SubscriptionEntity } from '../database/entities';
import { evaluateSubscription } from './entitlement.service';

/** A data source, an entity manager or a repository's manager: anything that can run one query. */
export interface Queryable {
  query<T = unknown>(sql: string, parameters?: unknown[]): Promise<T>;
}

/**
 * The owner's active plan, or null without one, read straight from a project or a user with one query. For code
 * outside the billing module (app allowances, owner photos) that only needs the plan id, so it doesn't import the
 * billing services. With billing off (development) everyone is on Pro.
 */
export async function readOwnerPlan(
  dataSource: Queryable,
  owner: { projectId: string } | { userId: string },
  billingEnabled: boolean,
): Promise<PlanId | null> {
  if (!billingEnabled) {
    return 'pro';
  }
  const [row] = (await dataSource.query(
    'projectId' in owner
      ? `SELECT s.plan, s.status, s."endsAt", s."pastDueSince"
           FROM projects p LEFT JOIN subscriptions s ON s."userId" = p."userId" AND s.product = 'pages'
          WHERE p.id = $1`
      : `SELECT s.plan, s.status, s."endsAt", s."pastDueSince" FROM subscriptions s WHERE s."userId" = $1 AND s.product = 'pages'`,
    ['projectId' in owner ? owner.projectId : owner.userId],
  )) as {
    plan: string | null;
    status: SubscriptionEntity['status'] | null;
    endsAt: Date | null;
    pastDueSince: Date | null;
  }[];
  if (
    !row?.status ||
    !evaluateSubscription({
      status: row.status,
      endsAt: row.endsAt,
      pastDueSince: row.pastDueSince,
    }).allowed
  ) {
    return null;
  }
  const plan = PlanIdSchema.safeParse(row.plan);
  return plan.success ? plan.data : null;
}

/**
 * USAGE-PRICING-PLAN UP0.3: how many projects this account may keep: its plan's fair-use ceiling, or the env's
 * `MAX_PROJECTS_PER_USER` without a plan. With billing off (development, tests) the env's number, so it stays
 * configurable there. Null (no limit) on a single-owner install (OPEN-SOURCE-PLAN OS1.4).
 */
export async function projectCap(
  dataSource: Queryable,
  config: AppConfigService,
  userId: string,
): Promise<number | null> {
  if (config.get('core').SINGLE_OWNER) {
    return null;
  }
  const freeCap = config.get('core').MAX_PROJECTS_PER_USER;
  if (!config.get('billing').BILLING_ENABLED) {
    return freeCap;
  }
  return maxProjects(await readOwnerPlan(dataSource, { userId }, true), freeCap);
}
