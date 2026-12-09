import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { AppUsage } from '@repo/shared/app';
import {
  type AppAllowance,
  appSafetyCeiling,
  PREVIEW_APP_ALLOWANCE,
  type PlanId,
} from '@repo/shared/plans';
import { DataSource } from 'typeorm';
import { readOwnerPlan } from '../../plans/owner-plan';
import { AppConfigService } from '../../config/app-config.service';
import { type AppScope, AppDbService } from '../app-db.service';
import { meterLimit, ownerAllowance, ownerEmailAllowance } from '../../plans/install-limits';

export type AllowanceKind = keyof AppAllowance;

export function formatAllowanceBytes(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  return gb >= 1 ? `${Number(gb.toFixed(1))} GB` : `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * The words shown when an allowance is full. The preview's test data is the owner's, so it says where to make room;
 * a live app's visitors see only that it can't take more, never the owner's plan.
 */
export function allowanceFullMessage(
  kind: AllowanceKind,
  env: 'live' | 'preview',
  limit: number,
): string {
  if (env === 'live') {
    return kind === 'accounts'
      ? "This app isn't taking new accounts right now."
      : kind === 'storageBytes'
        ? "This app can't take more uploads right now."
        : "This app can't save more right now.";
  }
  const amount =
    kind === 'records'
      ? `${limit.toLocaleString('en-US')} records`
      : kind === 'accounts'
        ? `${limit.toLocaleString('en-US')} test accounts`
        : `${formatAllowanceBytes(limit)} of files`;
  const where =
    kind === 'records'
      ? 'Delete some in Cloud → Database'
      : kind === 'accounts'
        ? 'Remove one in Cloud → Users'
        : 'Delete some in Cloud → File storage';
  return `Your previews' test data is full (${amount} across your projects, the most your plan holds). ${where}, or choose a bigger plan.`;
}

/** Records in this scope's env, all tables together. */
export async function countRecords(s: AppScope): Promise<number> {
  const [row] = await s.manager.query<{ n: number }[]>(
    `SELECT count(*)::int AS n FROM app_records WHERE "projectId"=$1 AND env=$2 AND "deletedAt" IS NULL`,
    [s.projectId, s.env],
  );
  return row?.n ?? 0;
}

/** Visitor accounts; the AI's temporary test accounts (they expire) don't count. */
export async function countAccounts(s: AppScope): Promise<number> {
  const [row] = await s.manager.query<{ n: number }[]>(
    `SELECT count(*)::int AS n FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND "expiresAt" IS NULL`,
    [s.projectId, s.env],
  );
  return row?.n ?? 0;
}

/** Bytes of visitor uploads in this project's env. */
export async function storageUsed(s: AppScope): Promise<number> {
  const [row] = await s.manager.query<{ n: string | null }[]>(
    `SELECT COALESCE(SUM((value->>'size')::bigint),0)::text AS n FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='file'`,
    [s.projectId, s.env],
  );
  return Number(row?.n ?? 0);
}

/**
 * USAGE-PRICING-PLAN UP0.2: the owner's usage in this env across all their projects (migration 047's function; the app
 * role can't see other projects itself). Live storage includes the owner's own photos.
 */
export async function ownerUsage(s: AppScope, kind: AllowanceKind): Promise<number> {
  const [row] = await s.manager.query<{ n: string | null }[]>(
    `SELECT orngpages_owner_usage($1, $2, $3)::text AS n`,
    [s.projectId, s.env, kind === 'storageBytes' ? 'storage' : kind],
  );
  return Number(row?.n ?? 0);
}

/** OFFER-PLAN OF3.6 / UP0.2: file storage for the account, in this env. */
export function fileStorageUsed(s: AppScope): Promise<number> {
  return ownerUsage(s, 'storageBytes');
}

/** Allowances are the account's (UP0.2); the safety ceilings below stay per project, so a visitor's write counts one
 * project's rows, never the whole account's. */
const COUNTERS: Record<AllowanceKind, (s: AppScope) => Promise<number>> = {
  records: (s) => ownerUsage(s, 'records'),
  accounts: (s) => ownerUsage(s, 'accounts'),
  storageBytes: fileStorageUsed,
};

/** OFFER-PLAN OF6: what a live app's users see at a safety ceiling. Never the owner's plan or the numbers. */
export function ceilingMessage(kind: 'records' | 'accounts'): string {
  return kind === 'accounts'
    ? "This app isn't taking new sign-ups right now. Please try again later."
    : "This app can't save anything new right now. Please try again later.";
}

/**
 * New records from the app's users: the preview stops at its allowance; a live project goes past its allowance (the
 * owner is warned, OF3.4) and stops only at the safety ceiling (OF6.1), which `RuntimeDataService.transaction` put on
 * the scope. Call it after the write's lock.
 */
export async function assertRecordRoom(s: AppScope, adding = 1): Promise<void> {
  if (s.env === 'preview') {
    return assertRoom(s, 'records', s.allowance ?? PREVIEW_APP_ALLOWANCE, adding);
  }
  if (s.recordCeiling !== undefined && (await countRecords(s)) + adding > s.recordCeiling) {
    throw new ConflictException(ceilingMessage('records'));
  }
}

/**
 * OFFER-PLAN OF6.6: a new sign-up. The preview stops at its allowance; a live project goes past its users allowance
 * and stops only at twice it. Existing users always sign in. Call it after the sign-in lock.
 */
export async function assertSignupRoom(s: AppScope, allowance: AppAllowance): Promise<void> {
  if (s.env === 'preview') {
    return assertRoom(s, 'accounts', allowance);
  }
  if ((await countAccounts(s)) + 1 > appSafetyCeiling(allowance).accounts) {
    throw new ConflictException(ceilingMessage('accounts'));
  }
}

/** First day of this month, UTC: emails are metered per calendar month. */
export const MONTH_START_SQL = `date_trunc('month', now(), 'UTC')`;

/** OFFER-PLAN OF3.3: emails the account's live apps sent this month (sign-in links, order emails). */
export async function emailsThisMonth(dataSource: DataSource, userId: string): Promise<number> {
  const [row] = await dataSource.query<{ n: number }[]>(
    `SELECT count(*)::int AS n FROM app_email_log
      WHERE "userId" = $1 AND env = 'live' AND "createdAt" >= ${MONTH_START_SQL}`,
    [userId],
  );
  return row?.n ?? 0;
}

/** How long a project's plan is trusted before it's read again: every visitor write checks the ceiling. */
const PLAN_CACHE_MS = 60_000;

/**
 * Throws 409 when adding `adding` more of `kind` would pass `allowance`. Call it inside the write's own scope, after
 * the lock the write already takes, so two writes can't both see room for one.
 */
export async function assertRoom(
  s: AppScope,
  kind: AllowanceKind,
  allowance: AppAllowance,
  adding = 1,
): Promise<void> {
  const used = await COUNTERS[kind](s);
  if (used + adding > allowance[kind]) {
    throw new ConflictException(allowanceFullMessage(kind, s.env, allowance[kind]));
  }
}

/**
 * OFFER-PLAN OF4 / USAGE-PRICING-PLAN UP0.2: what the owner's apps may hold in each data env, all their projects
 * together, and how much they hold. Both envs follow the owner's plan, read from the few columns the app role may read
 * (migration 034), so it works in the `apps` process too.
 */
@Injectable()
export class AppAllowanceService {
  private readonly plans = new Map<string, { plan: PlanId | null; at: number }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly db: AppDbService,
    private readonly config: AppConfigService,
  ) {}

  /** The owner's active plan, or null without one (kept a minute per project). With billing off (development)
   * everyone is on Pro. */
  async plan(projectId: string): Promise<PlanId | null> {
    const cached = this.plans.get(projectId);
    if (cached && Date.now() - cached.at < PLAN_CACHE_MS) {
      return cached.plan;
    }
    const plan = await this.readPlan(projectId);
    if (this.plans.size > 5_000) {
      this.plans.clear();
    }
    this.plans.set(projectId, { plan, at: Date.now() });
    return plan;
  }

  /** OFFER-PLAN OF6: the live project's safety ceilings (records 5×, users 2× the plan's allowance). */
  async ceilings(projectId: string): Promise<{ records: number; accounts: number }> {
    return appSafetyCeiling(await this.allowance(projectId, 'live'));
  }

  private readPlan(projectId: string): Promise<PlanId | null> {
    return readOwnerPlan(
      this.dataSource,
      { projectId },
      this.config.get('billing').BILLING_ENABLED,
    );
  }

  async allowance(projectId: string, env: 'live' | 'preview'): Promise<AppAllowance> {
    return ownerAllowance(this.config, env, await this.plan(projectId));
  }

  /** The account's usage in one env, all projects together (what the plan's pools count). */
  async usage(projectId: string, env: 'live' | 'preview'): Promise<AppUsage> {
    const allowance = await this.allowance(projectId, env);
    const [records, accounts, storage] = await this.db.withDataScope(projectId, env, async (s) => [
      await ownerUsage(s, 'records'),
      await ownerUsage(s, 'accounts'),
      await ownerUsage(s, 'storageBytes'),
    ]);
    return {
      env,
      records: { used: records, limit: meterLimit(allowance.records) },
      accounts: { used: accounts, limit: meterLimit(allowance.accounts) },
      storage: { used: storage, limit: meterLimit(allowance.storageBytes) },
      emails: env === 'live' ? await this.emails(projectId) : null,
    };
  }

  /** OFFER-PLAN OF3.3: the account's app emails this month against its allowance, and any email debt (OF5.7). */
  private async emails(projectId: string): Promise<AppUsage['emails']> {
    const [owner] = await this.dataSource.query<{ userId: string; emailDebt: string }[]>(
      `SELECT u.id AS "userId", u."creditsEmailDebt"::text AS "emailDebt"
         FROM projects p JOIN users u ON u.id = p."userId" WHERE p.id = $1`,
      [projectId],
    );
    if (!owner) {
      return null;
    }
    return {
      used: await emailsThisMonth(this.dataSource, owner.userId),
      limit: meterLimit(ownerEmailAllowance(this.config, await this.plan(projectId))),
      debt: Number(owner.emailDebt),
    };
  }
}
