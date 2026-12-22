import { z } from 'zod';

/**
 * OPEN-SOURCE-PLAN OS0.16: what the core needs to know about plans and credits: the credit units and how they're
 * shown, the plan ids, and the limits the core enforces (live sites, projects, app data, emails). Prices, packs,
 * welcome credits and OrngBot's plans are the hosted product's (`@repo/billing`, which re-exports this).
 * A self-hosted install has no plan and no limits (OS1.4); these numbers apply where a plan does.
 */

export const PlanIdSchema = z.enum(['starter', 'pro', 'business', 'custom']);
export type PlanId = z.infer<typeof PlanIdSchema>;

/** The plans an owner can buy themselves; Custom is set up by our team. */
export const SelfServePlanIdSchema = z.enum(['starter', 'pro', 'business']);
export type SelfServePlanId = z.infer<typeof SelfServePlanIdSchema>;
export const SELF_SERVE_PLANS: readonly SelfServePlanId[] = SelfServePlanIdSchema.options;

export function isSelfServePlan(plan: PlanId | null | undefined): plan is SelfServePlanId {
  return plan === 'starter' || plan === 'pro' || plan === 'business';
}

export const BillingIntervalSchema = z.enum(['month', 'year']);
export type BillingInterval = z.infer<typeof BillingIntervalSchema>;

/** Which product a subscription, a ledger row or a wallet belongs to. */
export const BillingProductSchema = z.enum(['pages', 'bot']);
export type BillingProduct = z.infer<typeof BillingProductSchema>;

/** Z3.1: balances, holds and charges are integer micro-dollars. 1 credit = $0.01 of AI cost = 10,000 micros. */
export const MICROS_PER_USD = 1_000_000;
export const MICROS_PER_CREDIT = 10_000;

export function creditsToMicros(credits: number): number {
  return Math.round(credits * MICROS_PER_CREDIT);
}

export function usdToMicros(usd: number): number {
  return Math.round(usd * MICROS_PER_USD);
}

/** What a plan gives that the core counts: how many projects stay live and the credits granted each month. */
export interface PlanLimits {
  /** USAGE-PRICING-PLAN UP0.3: a fair-use ceiling against abuse, never shown on the pages ("No limit on projects"). */
  liveSites: number;
  /** Granted every month, on yearly plans too (Z6.1). Unused ones don't roll over (UP0.5). */
  monthlyCredits: number;
}

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  starter: { liveSites: 25, monthlyCredits: 200 },
  pro: { liveSites: 100, monthlyCredits: 500 },
  business: { liveSites: 250, monthlyCredits: 1_200 },
  // Set per customer by hand (P1.5); these are only the fallbacks.
  custom: { liveSites: 250, monthlyCredits: 1_200 },
};

/**
 * USAGE-PRICING-PLAN UP0.7: subscriptions bought before 2026-10-22 keep their price and these monthly credits (the new
 * credits on the old price would cost us more than half of it). They get the account pools and the fair-use ceiling
 * like everyone else. Changing plan moves them to today's prices and credits.
 */
export const LEGACY_MONTHLY_CREDITS: Partial<Record<PlanId, number>> = { starter: 100, pro: 250 };

/**
 * OFFER-PLAN OF1.10 (revised 2026-10-31): a Free account keeps one project live, on its own address. Custom domains
 * come with a plan; the store is on Free too.
 */
export const FREE_LIVE_SITES = 1;

/** How many projects an account may have live (null: no active plan, Free). */
export function liveSitesLimit(plan: PlanId | null): number {
  return plan ? PLAN_LIMITS[plan].liveSites : FREE_LIVE_SITES;
}

/**
 * CODE-EXPORT-PLAN CE7.1 (CE0.4, CE0.9): features that come with any plan (Starter and up). Free (no active plan) sees
 * them with "Comes with Starter". One list, so the API's gates and the dashboard agree.
 */
export const PLAN_FEATURES = [
  'githubSync',
  'codeEditing',
  // ORNGBOT-CONNECT-PLAN OC3.1: no `chatbotLive`: a connected chatbot is live on any plan, paid on OrngBot.
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

/** Whether an account on `plan` (null: no active plan) has `feature`. */
export function planAllows(plan: PlanId | null, _feature: PlanFeature): boolean {
  return plan !== null;
}

/**
 * USAGE-PRICING-PLAN UP0.3: a fair-use ceiling on how many projects an account keeps (drafts included), never shown on
 * the pages ("No limit on projects"). Without a plan, the env's `MAX_PROJECTS_PER_USER` (Free).
 */
export const PROJECT_FAIR_USE: Record<PlanId, number> = {
  starter: 50,
  pro: 200,
  business: 500,
  custom: 500,
};

export function maxProjects(plan: PlanId | null, freeCap: number): number {
  return plan ? Math.max(PROJECT_FAIR_USE[plan], freeCap) : freeCap;
}

/** USAGE-PRICING-PLAN UP0.2: what the account's apps may hold in one data env (preview or live), all its projects
 * together. */
export interface AppAllowance {
  /** Database records, all tables together. */
  records: number;
  /** Visitor accounts (Users). The AI's temporary test accounts don't count. */
  accounts: number;
  /** Files visitors uploaded (File storage). Live: the whole account, all its projects' live files together. */
  storageBytes: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

/**
 * OFFER-PLAN OF1.4 / USAGE-PRICING-PLAN UP0.2: the live allowance on each plan, for the whole account (all its live
 * projects together). Custom uses Business's until agreed otherwise. Records and users are allowances the owner is
 * warned about (OF3.4), not walls for the app's users: the owner's (and the AI's) own records and the users the owner
 * adds stop at them, while visitors' writes and new sign-ups go on up to the safety ceilings (`APP_SAFETY_CEILING`).
 * Storage counts visitors' uploads and the owner's own photos; new uploads stop at it.
 * Pro's 150,000 records and 25,000 users keep every Pro owner from before the pools (up to 5 projects of 25,000
 * records) inside them. EXTERNAL-BACKEND-PLAN EB0.26 (you, 2026-12-22): storage raised to 1 GB, 10, 50 and 100 GB, in
 * line with Wix and Hostinger, as it comes to hold mostly the sites' own photos and files.
 */
export const LIVE_APP_ALLOWANCE: Record<PlanId, AppAllowance> = {
  starter: { records: 10_000, accounts: 2_500, storageBytes: 10 * GB },
  pro: { records: 150_000, accounts: 25_000, storageBytes: 50 * GB },
  business: { records: 300_000, accounts: 50_000, storageBytes: 100 * GB },
  custom: { records: 300_000, accounts: 50_000, storageBytes: 100 * GB },
};

/** OF1.10 (2026-10-31): a Free account's one live project. Storage holds the owner's photos and visitors' uploads. */
export const FREE_LIVE_APP_ALLOWANCE: AppAllowance = {
  records: 1_000,
  accounts: 100,
  storageBytes: 1 * GB,
};

/**
 * OFFER-PLAN OF1.16 / OF6: hard limits for one live project, as multiples of the account's allowance. Past them new
 * records or new sign-ups stop with a plain message and our team is alerted (not the owner). Edits, deletes and
 * sign-ins go on. Per project, so a visitor's write counts one project's rows, never the whole account's.
 */
export const APP_SAFETY_CEILING = { records: 5, accounts: 2 } as const;

export function appSafetyCeiling(allowance: AppAllowance): { records: number; accounts: number } {
  return {
    records: allowance.records * APP_SAFETY_CEILING.records,
    accounts: allowance.accounts * APP_SAFETY_CEILING.accounts,
  };
}

/**
 * OFFER-PLAN OF1.4 / OF3.3: emails a month the owner's live apps send (sign-in links, order emails), for the whole
 * account. Past it each one costs `APP_EMAIL_OVERAGE_CREDITS` (Resend's overage price, 90¢ per 1,000, at 1 credit =
 * 1¢). With no credits left, the first `APP_EMAIL_GRACE_SHARE` more are on us; after that sign-in and order emails
 * still send, as email debt.
 */
export const APP_EMAIL_ALLOWANCE: Record<PlanId, number> = {
  starter: 2_500,
  pro: 5_000,
  business: 10_000,
  custom: 10_000,
};
/** A Free account's live app (OF1.10, 2026-10-31). */
export const FREE_APP_EMAILS = 100;
export const APP_EMAIL_OVERAGE_CREDITS = 0.09;
export const APP_EMAIL_GRACE_SHARE = 0.2;

/**
 * OFFER-PLAN OF7: how long projects are kept. After a plan ends, 90 days (reminders 14 and 3 days before); on a Free
 * account with no sign-in or activity, 12 months (reminders 30 and 7 days before). The account and its pack credits
 * always stay; deleted projects can still be restored for `PROJECT_RESTORE_DAYS` before they're purged.
 */
export const PROJECT_RETENTION = {
  planEndedDays: 90,
  planEndedNotices: [14, 3],
  inactiveFreeMonths: 12,
  inactiveFreeNotices: [30, 7],
} as const;

/** The account's monthly email allowance; without an active plan, Free's. */
export function appEmailAllowance(plan: PlanId | null): number {
  return plan ? APP_EMAIL_ALLOWANCE[plan] : FREE_APP_EMAILS;
}

/** The emails a month that are on us once the owner has no credits left (Free 20, Starter 500, Pro 1,000). */
export function appEmailGrace(plan: PlanId | null): number {
  return Math.round(appEmailAllowance(plan) * APP_EMAIL_GRACE_SHARE);
}

/**
 * OFFER-PLAN OF4 / USAGE-PRICING-PLAN UP0.2: the preview's test data (building and testing), for the whole account.
 * Everything stops at the limit. `free` is an account without an active plan. 2026-10-31: cut to what testing needs
 * (the AI seeds 3 to 6 sample records, a shop about 20); data already over a new limit stays, new test data stops.
 */
export const PREVIEW_APP_ALLOWANCES: Record<PlanId | 'free', AppAllowance> = {
  free: { records: 250, accounts: 25, storageBytes: 100 * MB },
  starter: { records: 1_000, accounts: 50, storageBytes: 250 * MB },
  pro: { records: 2_500, accounts: 100, storageBytes: 1 * GB },
  business: { records: 5_000, accounts: 250, storageBytes: 2 * GB },
  custom: { records: 5_000, accounts: 250, storageBytes: 2 * GB },
};

/** A Free account's preview: the smallest, and what anything without a plan gets. */
export const PREVIEW_APP_ALLOWANCE: AppAllowance = PREVIEW_APP_ALLOWANCES.free;

/** The allowance for one env; without an active plan, Free's. */
export function appAllowance(env: 'live' | 'preview', plan: PlanId | null): AppAllowance {
  if (env === 'preview') return PREVIEW_APP_ALLOWANCES[plan ?? 'free'];
  return plan ? LIVE_APP_ALLOWANCE[plan] : FREE_LIVE_APP_ALLOWANCE;
}

/**
 * The kind of job a message turned into. Every one is charged its real AI cost (Z0.2–Z0.3); the kind sets how much it
 * holds at a time (`ACTION_HOLD_CREDITS`). `build` is a site's first build; `ask` covers questions and the setup chat
 * before the first build.
 */
export const CreditActionSchema = z.enum(['quick', 'section', 'redesign', 'build', 'ask']);
export type CreditAction = z.infer<typeof CreditActionSchema>;

export const ACTION_LABELS: Record<CreditAction, string> = {
  quick: 'Quick edit',
  section: 'Section or page',
  redesign: 'Full redesign',
  build: 'First build',
  ask: 'Question',
};

/**
 * Z3.5 / BUILDER-QUALITY-PLAN BQ0.4: what a job holds when it starts, and holds again each time it has spent what it
 * holds. There is no per-job limit (since 2026-10-17): a job runs until its work is done or the balance is gone, and
 * then it stops, keeps what it finished, and continues from there once the owner has credits again. Jobs no one pays
 * for (our team signed in as the owner, credits off) still stop at their starting hold.
 */
export const ACTION_HOLD_CREDITS: Record<CreditAction, number> = {
  // 2026-10-10: quick edits and questions run on the build model too (about 4 credits a typical edit), so their
  // hold went from 4 to 8: a few reads and a retry fit in one hold.
  quick: 8,
  section: 20,
  redesign: 60,
  build: 60,
  ask: 8,
};

/** The starting hold in USD (P2.3): a run's budget until it holds more. */
export const ACTION_HOLD_USD: Record<CreditAction, number> = Object.fromEntries(
  Object.entries(ACTION_HOLD_CREDITS).map(([action, credits]) => [
    action,
    (credits * MICROS_PER_CREDIT) / MICROS_PER_USD,
  ]),
) as Record<CreditAction, number>;

/** Z3.4: a job starts only with at least this many credits. */
export const MIN_CREDITS_TO_START = 0.5;

/** Z3.10: the low-balance warning shows at this share of the plan's monthly credits (or of the welcome credits). */
export const LOW_BALANCE_SHARE = 0.2;

/** Z2.3: shown near prices. */
export const CREDITS_EXPLAINER =
  'Credits match real AI usage. Small changes cost up to 1 credit. Failed requests are free.';

/** SIGNUP-ABUSE-PLAN S1.3: shown instead of "out of credits" to an account whose welcome credits were held back. */
export const WELCOME_WITHHELD_MESSAGE =
  "Free starter credits are limited per network. Contact us and we'll sort it out, or choose a plan to continue.";

/** Z3.10: one decimal ("183.6", "200"); anything above 0 but under 0.05 is "<0.1". */
export function formatCredits(micros: number): string {
  if (micros > 0 && micros < MICROS_PER_CREDIT / 20) {
    return '<0.1';
  }
  const tenths = Math.round(micros / (MICROS_PER_CREDIT / 10));
  // "1,880", "0.4": thousands get a comma.
  return (tenths / 10).toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(tenths / 10) ? 0 : 1,
    maximumFractionDigits: 1,
  });
}

/** "0.4 credits", "1 credit", "<0.1 credits". */
export function creditsLabel(micros: number): string {
  const text = formatCredits(micros);
  return `${text} credit${text === '1' ? '' : 's'}`;
}

export function formatUsd(amount: number): string {
  // Thousands get a comma ($1,428), as every other number on the pricing pages.
  return Number.isInteger(amount)
    ? `$${amount.toLocaleString('en-US')}`
    : `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Z14.6: the one sentence every place shows while a refund's used credits are owed. */
export function refundDebtMessage(micros: number): string {
  return `Your account has an outstanding balance of ${creditsLabel(micros)} from a refunded payment. New credits will cover it first.`;
}

/** OFFER-PLAN OF5.7: email debt, in its own words (never "refund"). */
export function emailDebtMessage(micros: number): string {
  return `Your apps sent sign-in and order emails after your credits ran out: ${creditsLabel(micros)}, taken from your next credits first.`;
}

/**
 * What the account owes, in plain words. `debt` is everything owed; `emailDebt` the part of it from emails (OF5.7),
 * so a refund's debt and an email debt each get their own sentence.
 */
export function debtMessage(debt: number, emailDebt = 0): string {
  const email = Math.min(Math.max(emailDebt, 0), debt);
  const refund = debt - email;
  return [refund > 0 ? refundDebtMessage(refund) : null, email > 0 ? emailDebtMessage(email) : null]
    .filter(Boolean)
    .join(' ');
}

export const BILLING_ERROR_CODES = {
  ALREADY_SUBSCRIBED: 'ALREADY_SUBSCRIBED',
  /** `EntitlementGuard` (B13.4.2) and `publish_site`'s own check (B13.4) both use this code for a 402. */
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',
  /** PRICING-PLAN P2.1: the owner's balance doesn't cover the action. */
  INSUFFICIENT_CREDITS: 'INSUFFICIENT_CREDITS',
  /** Z14.5: the account is flagged for a chargeback, so nothing can be bought until our team clears it. */
  CHARGEBACK: 'CHARGEBACK',
  /** USAGE-PRICING-PLAN UP0.9: credit packs need a paid plan in force; Free's next step is a plan (a 403). */
  PLAN_REQUIRED: 'PLAN_REQUIRED',
} as const;
