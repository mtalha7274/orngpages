import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { storeIncluded } from '@repo/shared/app';
import {
  type AppAllowance,
  LIVE_APP_ALLOWANCE,
  type PlanId,
  SELF_SERVE_PLANS,
} from '@repo/shared/plans';
import { DataSource, type EntityManager } from 'typeorm';
import { AppDbService } from '../apps/app-db.service';
import {
  countAccounts,
  countRecords,
  formatAllowanceBytes,
  ownerUsage,
  storageUsed,
} from '../apps/usage/app-allowance.service';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity, SubscriptionEntity } from '../database/entities';
import { evaluateSubscription } from '../plans/entitlement.service';
import { hasPlanLimits, ownerAllowance } from '../plans/install-limits';
import { projectCap, readOwnerPlan } from '../plans/owner-plan';
import { limitsFor } from '../plans/plan-limits';

/** What a project brings into an account: its live data and photos, and what else it needs from the plan. */
export interface Incoming {
  records: number;
  accounts: number;
  /** Visitors' uploads and the owner's photos (both count against the plan's storage, UP0.2). */
  storageBytes: number;
  /** It arrives live (a move of a published project); an import always lands unpublished. */
  published: boolean;
  /** It has a store's products (STORE-RETURN-PLAN: a plan that includes the store). */
  hasStore: boolean;
}

export type ArrivalCode = 'PROJECT_LIMIT_REACHED' | 'TRANSFER_NEEDS_PLAN' | 'PLAN_TOO_SMALL';

const KIND_WORDS: Record<keyof AppAllowance, (n: number) => string> = {
  records: (n) => `${n.toLocaleString('en-US')} records`,
  accounts: (n) => `${n.toLocaleString('en-US')} visitor accounts`,
  storageBytes: (n) => `${formatAllowanceBytes(n)} of photos and files`,
};

const planName = (plan: PlanId) => plan.charAt(0).toUpperCase() + plan.slice(1);

/**
 * The smallest self-serve plan whose live pools hold `needed`, or null when even Business doesn't (then: Custom).
 */
export function planThatFits(needed: AppAllowance): PlanId | null {
  return (
    SELF_SERVE_PLANS.find((plan) =>
      (Object.keys(needed) as (keyof AppAllowance)[]).every(
        (kind) => needed[kind] <= LIVE_APP_ALLOWANCE[plan][kind],
      ),
    ) ?? null
  );
}

/**
 * The words for a project that doesn't fit: each pool it overflows, with the numbers, and the plan that holds it.
 * Exported for the tests and the dashboard's copy.
 */
export function overflowMessage(
  incoming: Pick<Incoming, 'records' | 'accounts' | 'storageBytes'>,
  used: AppAllowance,
  allowance: AppAllowance,
): string | null {
  const kinds = (Object.keys(KIND_WORDS) as (keyof AppAllowance)[]).filter(
    (kind) => used[kind] + incoming[kind] > allowance[kind],
  );
  if (kinds.length === 0) return null;
  const parts = kinds.map((kind) => {
    const words = KIND_WORDS[kind];
    return used[kind] > 0
      ? `it has ${words(incoming[kind])} and your projects already have ${words(used[kind])}, of the ${words(allowance[kind])} your plan holds`
      : `it has ${words(incoming[kind])}, and your plan holds ${words(allowance[kind])}`;
  });
  const needed: AppAllowance = {
    records: used.records + incoming.records,
    accounts: used.accounts + incoming.accounts,
    storageBytes: used.storageBytes + incoming.storageBytes,
  };
  const fits = planThatFits(needed);
  const next = fits
    ? `${planName(fits)} holds it. Choose ${planName(fits)}, or make room, and try again.`
    : 'That’s more than our plans hold: contact us for a custom plan.';
  return `This project doesn’t fit your plan: ${parts.join('; ')}. ${next}`;
}

/**
 * SELF-HOSTED-TO-HOSTED OS6.19, OS6.26: one check for every project arriving in an account, a move between accounts
 * (`ProjectTransfersService.accept`) or an import from a file, so a rule added for one applies to both:
 * - a free project slot (`projectCap`);
 * - room in the account's live pools for its records, visitor accounts and storage (on top of what the account holds);
 * - a free live-site slot when it arrives published;
 * - a plan that includes the store when it has one.
 * A self-hosted install has no plan limits (OS1.4), except `UPLOADS_LIMIT_GB` on storage.
 */
@Injectable()
export class ArrivalService {
  constructor(
    private readonly config: AppConfigService,
    private readonly appDb: AppDbService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** A project's own live data and photos: what moving it brings. */
  async projectUsage(
    projectId: string,
  ): Promise<Pick<Incoming, 'records' | 'accounts' | 'storageBytes'>> {
    const [own, photos] = await Promise.all([
      this.appDb.withAppScope(projectId, 'live', async (s) => ({
        records: await countRecords(s),
        accounts: await countAccounts(s),
        files: await storageUsed(s),
      })),
      this.dataSource.query<{ n: string | null }[]>(
        `SELECT COALESCE(SUM("sizeBytes"), 0)::text AS n FROM assets WHERE "projectId" = $1 AND status <> 'FAILED'`,
        [projectId],
      ),
    ]);
    return {
      records: own.records,
      accounts: own.accounts,
      storageBytes: own.files + Number(photos[0]?.n ?? 0),
    };
  }

  /** What the account's live pools already hold, all its projects together. */
  async accountUsage(userId: string): Promise<AppAllowance> {
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM projects WHERE "userId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [userId],
    );
    const anyProject = rows[0]?.id;
    if (!anyProject) return { records: 0, accounts: 0, storageBytes: 0 };
    // `orngpages_owner_usage` totals every project of the owner of the project it's given.
    return this.appDb.withAppScope(anyProject, 'live', async (s) => ({
      records: await ownerUsage(s, 'records'),
      accounts: await ownerUsage(s, 'accounts'),
      storageBytes: await ownerUsage(s, 'storageBytes'),
    }));
  }

  /** The account's plan, or null without one. With billing off (development) everyone is on Pro. */
  private plan(manager: EntityManager, userId: string): Promise<PlanId | null> {
    return readOwnerPlan(manager, { userId }, this.config.get('billing').BILLING_ENABLED);
  }

  /** Throws a 409 with the reason when the project can't arrive in `recipientId`'s account. */
  async assertFits(manager: EntityManager, recipientId: string, incoming: Incoming): Promise<void> {
    const count = await manager.countBy(ProjectEntity, { userId: recipientId });
    const cap = await projectCap(manager, this.config, recipientId);
    if (cap !== null && count >= cap) {
      conflict(
        'PROJECT_LIMIT_REACHED',
        'Your account has reached its project limit. Remove a project, or choose a plan, and try again.',
      );
    }

    const plan = await this.plan(manager, recipientId);
    const allowance = ownerAllowance(this.config, 'live', plan);
    if (hasPlanLimits(this.config) || Number.isFinite(allowance.storageBytes)) {
      const used = await this.accountUsage(recipientId);
      const message = overflowMessage(incoming, used, allowance);
      if (message) conflict('PLAN_TOO_SMALL', message);
    }

    if (!this.config.get('billing').BILLING_ENABLED) return;
    if (incoming.published) {
      const subscription = await manager.findOne(SubscriptionEntity, {
        where: { userId: recipientId, product: 'pages' },
        lock: { mode: 'pessimistic_write' },
      });
      const published = await manager.countBy(ProjectEntity, {
        userId: recipientId,
        status: 'PUBLISHED',
      });
      // Always one more live project, even though the incoming one is already live (with its old owner).
      if (
        !subscription ||
        !evaluateSubscription(subscription).allowed ||
        published >= limitsFor(subscription).liveSites
      ) {
        conflict(
          'TRANSFER_NEEDS_PLAN',
          'Your plan needs capacity for another live project before you can accept.',
        );
      }
    }
    if (incoming.hasStore && !storeIncluded(plan)) {
      conflict(
        'TRANSFER_NEEDS_PLAN',
        'Your plan must support this project’s store before you can accept.',
      );
    }
  }
}

function conflict(code: ArrivalCode, message: string): never {
  throw new ConflictException({ code, message });
}
