import { z } from 'zod';
import {
  BillingIntervalSchema,
  PlanIdSchema,
  SelfServePlanIdSchema,
  type BillingInterval,
  type PlanId,
} from '../plans';
import {
  type AccountFeature,
  type AccountProduct,
  AccountProductSchema,
  type SignupBlockReason,
} from '../auth';
import { PRODUCT_NAME } from '../brand';
import { SlugSchema } from '../utils/slug';

/**
 * ADMIN-PLAN A1.4: the operator dashboard's API (`/api/v1/admin/*`). Requests are zod schemas (validated by the
 * api); responses are plain types built field by field in `backend/src/admin`, so no entity column leaks.
 */

// ---------------------------------------------------------------------------------------------------------------
// Session

export const AdminLoginRequestSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(256),
});
export type AdminLoginRequest = z.infer<typeof AdminLoginRequestSchema>;

export interface AdminMe {
  email: string;
  expiresAt: string;
}

export interface AdminMeta {
  appEnv: 'dev' | 'prod';
  nodeEnv: string;
  database: string;
  /** Paddle sandbox (`test`) or live account; `off` when billing is off. */
  billingMode: 'test' | 'live' | 'off';
  appUrl: string;
  apiUrl: string;
  rootDomain: string;
  bullBoardUrl: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Lists

const booleanFlag = z.enum(['true', 'false']).optional();

export const AdminPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(200).optional(),
  sort: z.string().max(40).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
  /** `csv` returns every matching row (up to 10k) as a download instead of a page. */
  format: z.enum(['json', 'csv']).default('json'),
});
export type AdminPageQuery = z.infer<typeof AdminPageQuerySchema>;

export interface AdminPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const SubscriptionSourceSchema = z.enum(['paid', 'manual']);
export type SubscriptionSource = z.infer<typeof SubscriptionSourceSchema>;

export const AdminUsersQuerySchema = AdminPageQuerySchema.extend({
  /** ORNGBOT-AUTH-PLAN BS3.9: OrngPages or OrngBot accounts (both when absent). */
  product: AccountProductSchema.optional(),
  plan: PlanIdSchema.or(z.literal('none')).optional(),
  source: SubscriptionSourceSchema.optional(),
  status: z.string().max(40).optional(),
  verified: booleanFlag,
  published: booleanFlag,
  suspended: booleanFlag,
  /** OFFER-PLAN OF3.8: owes for app emails sent with no credits left. */
  emailDebt: booleanFlag,
});
export type AdminUsersQuery = z.infer<typeof AdminUsersQuerySchema>;

export const AdminProjectsQuerySchema = AdminPageQuerySchema.extend({
  status: z.enum(['DRAFT', 'PUBLISHED', 'UNPUBLISHED']).optional(),
  deleted: booleanFlag,
  takenDown: booleanFlag,
  customDomain: booleanFlag,
  /** OFFER-PLAN OF6.4: the live app is at a safety ceiling. */
  appCeiling: booleanFlag,
  userId: z.uuid().optional(),
});
export type AdminProjectsQuery = z.infer<typeof AdminProjectsQuerySchema>;

export const AdminSubscriptionsQuerySchema = AdminPageQuerySchema.extend({
  source: SubscriptionSourceSchema.optional(),
  plan: PlanIdSchema.optional(),
  status: z.string().max(40).optional(),
});
export type AdminSubscriptionsQuery = z.infer<typeof AdminSubscriptionsQuerySchema>;

export const AdminLedgerQuerySchema = AdminPageQuerySchema.extend({
  userId: z.uuid().optional(),
  kind: z
    .enum([
      'grant',
      'purchase',
      'hold',
      'charge',
      'release',
      'refund',
      'expire',
      'adjust',
      'overflow',
      'refund_debt',
      'chargeback_debt',
      'debt_payoff',
      'admin_adjustment',
      'template',
      'email',
      'email_debt',
      'assistant',
      'app_ai',
    ])
    .optional(),
  bucket: z.enum(['subscription', 'welcome', 'pack', 'debt']).optional(),
});
export type AdminLedgerQuery = z.infer<typeof AdminLedgerQuerySchema>;

export const AdminRunsQuerySchema = AdminPageQuerySchema.extend({
  userId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  status: z.string().max(40).optional(),
  /** Runs that ended with an error. */
  failed: booleanFlag,
  /** Runs that spent at least 90% of their action's cost ceiling. */
  nearCeiling: booleanFlag,
  impersonated: booleanFlag,
});
export type AdminRunsQuery = z.infer<typeof AdminRunsQuerySchema>;

export const AdminAuditQuerySchema = AdminPageQuerySchema.extend({
  action: z.string().max(80).optional(),
  targetId: z.string().max(80).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export type AdminAuditQuery = z.infer<typeof AdminAuditQuerySchema>;

export const AdminBillingEventsQuerySchema = AdminPageQuerySchema.extend({
  type: z.string().max(80).optional(),
});
export type AdminBillingEventsQuery = z.infer<typeof AdminBillingEventsQuerySchema>;

export const AdminUsageQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  userId: z.uuid().optional(),
  /** One product's accounts (you, 2026-12-14: each product's numbers on its own pages). OrngPages' include calls
   * with no account (platform work); absent: every call. Agent runs and their credits are OrngPages' only. */
  product: AccountProductSchema.optional(),
});
export type AdminUsageQuery = z.infer<typeof AdminUsageQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Actions. Every write may take a reason for the audit log (optional since 2026-12-07: you); who did it is on the
// session.

export const AdminReasonSchema = z.string().trim().max(500).default('');

export const AdminReasonRequestSchema = z.object({ reason: AdminReasonSchema });
export type AdminReasonRequest = z.infer<typeof AdminReasonRequestSchema>;

export const AdminUpdateUserRequestSchema = z.object({
  name: z.string().trim().max(120).nullable().optional(),
  email: z.email().optional(),
  reason: AdminReasonSchema,
});
export type AdminUpdateUserRequest = z.infer<typeof AdminUpdateUserRequestSchema>;

export const AdminDeleteUserRequestSchema = z.object({
  confirmEmail: z.string().min(1),
  reason: AdminReasonSchema,
});
export type AdminDeleteUserRequest = z.infer<typeof AdminDeleteUserRequestSchema>;

export const AdminAdjustCreditsRequestSchema = z.object({
  /** Credits, up to one decimal. */
  delta: z
    .number()
    .min(-100_000)
    .max(100_000)
    .refine((value) => value !== 0, 'Enter a non-zero amount')
    .refine((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9, 'At most one decimal'),
  /** `debt` (Z11) forgives up to what a chargeback left owing. */
  bucket: z.enum(['subscription', 'welcome', 'pack', 'debt']),
  reason: AdminReasonSchema,
});
export type AdminAdjustCreditsRequest = z.infer<typeof AdminAdjustCreditsRequestSchema>;

/** Z14.5: flag an account for a chargeback. `purchaseRef` (a pack's `order:<id>` or a plan payment's
 * `invoice:<id>`, both Paddle transaction ids) takes that payment back in full now, without waiting for its refund. */
export const AdminChargebackRequestSchema = z.object({
  purchaseRef: z
    .string()
    .trim()
    .regex(/^(order|invoice):\d+$/, 'Use order:<id> or invoice:<id>')
    .nullable()
    .optional(),
  reason: AdminReasonSchema,
});
export type AdminChargebackRequest = z.infer<typeof AdminChargebackRequestSchema>;

export const AdminRefillDateRequestSchema = z.object({
  refillsAt: z.iso.datetime({ offset: true }).nullable(),
  reason: AdminReasonSchema,
});
export type AdminRefillDateRequest = z.infer<typeof AdminRefillDateRequestSchema>;

export const AdminAiCapRequestSchema = z.object({
  /** Null: no daily cap (the default; credits limit spend). */
  limitUsd: z.number().positive().max(10_000).nullable(),
  reason: AdminReasonSchema,
});
export type AdminAiCapRequest = z.infer<typeof AdminAiCapRequestSchema>;

export const AdminManualPlanRequestSchema = z.object({
  plan: PlanIdSchema,
  monthlyCredits: z.number().int().min(0).max(1_000_000),
  liveSites: z.number().int().min(1).max(1_000),
  /** Null: no end date. */
  endsAt: z.iso.datetime({ offset: true }).nullable(),
  reason: AdminReasonSchema,
});
export type AdminManualPlanRequest = z.infer<typeof AdminManualPlanRequestSchema>;

/** ORNGBOT-PRICING-PLAN BP15: a free OrngBot plan our team gives (the front page bot's account, partners). */
export const AdminBotPlanRequestSchema = z.object({
  plan: z.enum(['basic', 'growth', 'agency', 'custom']),
  monthlyCredits: z.number().int().min(0).max(1_000_000),
  bots: z.number().int().min(1).max(1_000),
  /** Null: no end date. */
  endsAt: z.iso.datetime({ offset: true }).nullable(),
  reason: AdminReasonSchema,
});
export type AdminBotPlanRequest = z.infer<typeof AdminBotPlanRequestSchema>;

export const AdminChangePaidPlanRequestSchema = z.object({
  plan: SelfServePlanIdSchema,
  interval: BillingIntervalSchema,
  /** Needed when the new plan has fewer live sites than are published now. */
  keepProjectIds: z.array(z.uuid()).optional(),
  reason: AdminReasonSchema,
});
export type AdminChangePaidPlanRequest = z.infer<typeof AdminChangePaidPlanRequestSchema>;

export const AdminCustomLimitsRequestSchema = z.object({
  liveSites: z.number().int().min(1).max(1_000).nullable(),
  monthlyCredits: z.number().int().min(0).max(1_000_000).nullable(),
  reason: AdminReasonSchema,
});
export type AdminCustomLimitsRequest = z.infer<typeof AdminCustomLimitsRequestSchema>;

export const AdminCancelRequestSchema = z.object({
  mode: z.enum(['period_end', 'resume', 'now']),
  reason: AdminReasonSchema,
});
export type AdminCancelRequest = z.infer<typeof AdminCancelRequestSchema>;

export const AdminChangeSlugRequestSchema = z.object({
  slug: SlugSchema,
  reason: AdminReasonSchema,
});
export type AdminChangeSlugRequest = z.infer<typeof AdminChangeSlugRequestSchema>;

export const AdminHardDeleteRequestSchema = z.object({
  confirmSlug: z.string().min(1),
  reason: AdminReasonSchema,
});
export type AdminHardDeleteRequest = z.infer<typeof AdminHardDeleteRequestSchema>;

export interface AdminImpersonation {
  url: string;
  expiresAt: string;
}

/** How long an "Open as user" session lasts (A4.1). */
export const IMPERSONATION_TTL_MS = 30 * 60 * 1000;

// ---------------------------------------------------------------------------------------------------------------
// Responses

export interface AdminSubscription {
  id: string;
  userId: string;
  email: string;
  source: SubscriptionSource;
  plan: PlanId;
  interval: BillingInterval;
  status: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  pastDueSince: string | null;
  endsAt: string | null;
  customLiveSites: number | null;
  customMonthlyCredits: number | null;
  /** What the plan gives, after Custom's agreed numbers. */
  liveSites: number;
  monthlyCredits: number;
  providerSubscriptionId: string | null;
  providerVariantId: string | null;
  pendingPlan: PlanId | null;
  createdAt: string;
}

/** ORNGBOT-AUTH-PLAN BS3.9: an OrngBot account's plan as the admin shows it. */
export interface AdminBotPlan {
  /** An OrngBot plan id (`BotPlanId`, hosted only: `@repo/billing`). */
  plan: string;
  source: SubscriptionSource;
  status: string;
  interval: BillingInterval;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  endsAt: string | null;
  /** A free (manual) or Custom plan's own numbers; null on a price-list plan. */
  monthlyCredits: number | null;
  bots: number | null;
  providerSubscriptionId: string | null;
}

export interface AdminUserRow {
  /** ORNGBOT-AUTH-PLAN BS3.9: the account's product (separate accounts per product). */
  product: AccountProduct;
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  emailVerifiedAt: string | null;
  suspendedAt: string | null;
  plan: PlanId | null;
  source: SubscriptionSource | null;
  subscriptionStatus: string | null;
  /** Micro-dollars (1 credit = 10,000). */
  creditsMicros: number;
  sites: number;
  publishedSites: number;
  aiCost30dUsd: number;
  lastActiveAt: string | null;
  /** Z14.5: our team flagged the account for a chargeback (the "chargeback" badge); purchases are blocked. */
  chargebackAt: string | null;
}

export interface AdminUserDetail extends AdminUserRow {
  billingCustomerId: string | null;
  /** Micro-dollars per bucket, in the account's own wallet (OrngBot's for an OrngBot account, BS3.9). */
  creditsSubscription: number;
  creditsWelcome: number;
  creditsPack: number;
  /** Z11: micros still owed after a chargeback. */
  creditsDebt: number;
  creditsRefillsAt: string | null;
  welcomeCreditsAt: string | null;
  /** SIGNUP-ABUSE-PLAN S1.4: welcome credits held back (one free start per network). */
  welcomeWithheldAt: string | null;
  /** S3.5: set when a later check found a problem with the signup (e.g. `no_mx`). */
  flaggedAt: string | null;
  flagReason: string | null;
  aiDailyCostLimitUsd: number | null;
  aiSpendTodayUsd: number;
  /** CLONE-IMPORT-PLAN AF2.1: the features our team switched on for this account (`users.features`). */
  features: string[];
  activeSessions: number;
  /** ANALYTICS-SEO-PLAN AS8.7: how the account signs in. */
  signInMethods: { password: boolean; google: { email: string } | null };
  /** The OrngPages plan (OrngPages accounts; always null for an OrngBot account). */
  subscription: AdminSubscription | null;
  /** ORNGBOT-AUTH-PLAN BS3.9: the OrngBot plan (OrngBot accounts; always null for an OrngPages account). */
  botPlan: AdminBotPlan | null;
  projects: AdminProjectRow[];
}

export interface AdminProjectRow {
  id: string;
  name: string;
  slug: string;
  userId: string;
  ownerEmail: string;
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';
  unpublishReason: string | null;
  takedownReason: string | null;
  customDomain: string | null;
  liveUrl: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** A screenshot of its home page exists (RE9: a personal email can show it). */
  hasThumbnail: boolean;
  aiCost30dUsd: number;
}

export interface AdminDeployment {
  id: string;
  status: string;
  triggeredBy: string;
  isRollback: boolean;
  error: string | null;
  createdAt: string;
  liveAt: string | null;
}

export interface AdminProjectDetail extends AdminProjectRow {
  businessType: string | null;
  thumbnailUrl: string | null;
  domain: {
    hostname: string;
    status: string;
    lastCheckedAt: string | null;
    connectedAt: string | null;
    diagnostics: unknown;
  } | null;
  deployments: AdminDeployment[];
  codeVersions: number;
  visits30d: number;
  sessions: AdminChatSession[];
  /** CLONE-IMPORT-PLAN CN4.4: the site this project was cloned from, and whether the owner ticked the rights box. */
  clonedFrom?: {
    url: string;
    at: string;
    rightsConfirmed: boolean;
    /** CN6.5: the last pixel comparison of the build with the source (0 to 1, overall and per page). */
    match?: { score: number; pages: { path: string; score: number }[]; passes: number; at: string };
  } | null;
  /** CLONE-IMPORT-PLAN IM4.4: the zip (or GitHub repo) this project was imported from. */
  importedFrom?: { source: 'zip' | 'github'; name: string; at: string } | null;
}

export interface AdminChatSession {
  id: string;
  title: string;
  status: string;
  lastActivityAt: string;
  createdAt: string;
}

export interface AdminChatMessage {
  id: string;
  role: string;
  runId: string | null;
  parts: unknown[];
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminChatTranscript {
  session: AdminChatSession & { projectId: string };
  messages: AdminChatMessage[];
  runs: AdminRun[];
}

export interface AdminRun {
  id: string;
  userId: string;
  email: string;
  projectId: string;
  projectName: string | null;
  sessionId: string;
  status: string;
  lane: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  creditAction: string | null;
  /** Micro-dollars charged. */
  creditsMicros: number;
  creditStatus: string | null;
  error: string | null;
  impersonationId: string | null;
  queuedAt: string;
  finishedAt: string | null;
  /** CHAT-BUILDER-PLAN Y1.2: how the turn ended (`done`, `partly_done`, `cut_off`…); null on older runs. */
  outcome: string | null;
  /** Y1.3: the owner's next message said this turn missed something. */
  corrected: boolean;
  /** FOLLOW-THROUGH-PLAN T2.4: the owner's requests and whether each was done (multi-part messages only). */
  requests: { title: string; status: string }[];
}

export interface AdminLedgerRow {
  id: string;
  userId: string;
  email: string;
  /** Micro-dollars. */
  delta: number;
  bucket: string;
  kind: string;
  runId: string | null;
  note: string | null;
  paymentRef: string | null;
  createdAt: string;
}

export interface AdminBillingEvent {
  id: string;
  type: string;
  processedAt: string;
}

export interface AdminAuditRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
}

export interface AdminDaySeries {
  day: string;
  signups: number;
  runs: number;
  costUsd: number;
  /** Micro-dollars. */
  creditsChargedMicros: number;
}

export interface AdminOverview {
  users: { total: number; new7d: number; new30d: number; verified: number; suspended: number };
  subscriptions: {
    byPlan: {
      plan: PlanId;
      interval: BillingInterval;
      source: SubscriptionSource;
      count: number;
    }[];
    pastDue: number;
    cancelling: number;
  };
  mrrUsd: number;
  packRevenue30dUsd: number;
  sites: { total: number; published: number };
  ai: {
    costTodayUsd: number;
    cost30dUsd: number;
    /** Micro-dollars. */
    creditsCharged30dMicros: number;
    creditRevenue30dUsd: number;
  };
  runs: { total24h: number; failed24h: number };
  /** SIGNUP-ABUSE-PLAN S8.2: refused signups and held-back welcome credits, by reason. */
  signupBlocks: { reason: SignupBlockReason; last7d: number; last30d: number }[];
  /** S3.5: accounts flagged by a later check. */
  flaggedUsers: number;
  /** OFFER-PLAN OF6.4: live apps at a safety ceiling. */
  appCeilingProjects: number;
  /** OFFER-PLAN OF3.8: accounts owing for app emails. */
  emailDebtUsers: number;
  series: AdminDaySeries[];
}

export interface AdminTokenTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
}

export interface AdminCreditsReportRow {
  action: string;
  plan: string;
  runs: number;
  charged: number;
  /** Micro-dollars charged. */
  creditsMicros: number;
  /** Z4.5: cost the balance couldn't cover (the job finished at 0), micro-dollars. */
  overflowMicros: number;
  costUsd: number;
  revenueUsd: number;
  /** AI cost as a share of the credits' net revenue; null when nothing was charged. */
  costShare: number | null;
  nearCeiling: number;
}

export interface AdminUsageReport {
  from: string;
  to: string;
  totals: AdminTokenTotals;
  byDay: (AdminTokenTotals & { day: string })[];
  byModel: (AdminTokenTotals & { model: string })[];
  byPurpose: (AdminTokenTotals & { purpose: string })[];
  byLane: { lane: string; runs: number; costUsd: number; creditsMicros: number }[];
  topUsers: (AdminTokenTotals & { userId: string; email: string })[];
  credits: AdminCreditsReportRow[];
  /** PRICING-UPDATED-PLAN Z12.8: what each model and host billed against our catalog estimate (calls that reported
   * a billed cost). Far apart means the catalog price is stale. */
  priceDrift: {
    model: string;
    host: string;
    calls: number;
    billedUsd: number;
    estimatedUsd: number;
  }[];
  freePlanCostUsd: number;
  netPerCreditUsd: number;
}

/** CHAT-BUILDER-PLAN Y1.4: the chat builder's goal numbers for one lane (or one day, with `lane` = the day). */
export interface AdminQualityRow {
  key: string;
  runs: number;
  /** Runs asked to change the site (quick and build lanes), not stopped or waiting on the owner. */
  changeRuns: number;
  done: number;
  partlyDone: number;
  failed: number;
  cutOff: number;
  corrected: number;
  /** Change runs that ended `done` with no correction from the owner within 10 minutes. */
  firstTryRate: number | null;
  /** Send → first visible change on the site, in ms. */
  firstChangeP50Ms: number | null;
  firstChangeP90Ms: number | null;
  /** One model call: start → finish, and start → first token. */
  stepP50Ms: number | null;
  stepP90Ms: number | null;
  ttftP50Ms: number | null;
  ttftP90Ms: number | null;
  /** AI cost per run that ended `done`. */
  costPerDoneUsd: number | null;
  callsPerRun: number | null;
}

/** FOLLOW-THROUGH-PLAN T7.2: one host that served model calls, how fast, and what it billed against our catalog price. */
export interface AdminHostRow {
  host: string;
  model: string;
  calls: number;
  ttftP50Ms: number | null;
  ttftP90Ms: number | null;
  stepP50Ms: number | null;
  stepP90Ms: number | null;
  costUsd: number;
  billedUsd: number | null;
}

/** An account on a feature's list, on the admin's Features page. */
export interface AdminFeatureAccount {
  id: string;
  email: string;
  name: string | null;
}

/**
 * One feature on the admin's Features page (you, 2026-12-07): its switch for everyone and its two account lists. While
 * it's on for everyone, `off` don't have it; while it's off, `on` do. The list not in use is kept for the next flip.
 */
export interface AdminFeatureRow {
  id: AccountFeature;
  name: string;
  description: string;
  everyone: boolean;
  /** When the switch for everyone last changed (null: never, it's at its default). */
  updatedAt: string | null;
  on: AdminFeatureAccount[];
  off: AdminFeatureAccount[];
}

export const AdminSetFeatureEveryoneRequestSchema = z.object({
  enabled: z.boolean(),
  reason: AdminReasonSchema,
});
export type AdminSetFeatureEveryoneRequest = z.infer<typeof AdminSetFeatureEveryoneRequestSchema>;

export interface AdminSetFeatureEveryoneResponse {
  feature: AdminFeatureRow;
  /** MF1.6, the AI chat only: runs waiting (queued, or for an answer) that were cancelled; nothing was charged. */
  cancelledRuns: number;
}

/** Adds an account to, or takes it off, one of a feature's lists. */
export const AdminSetFeatureAccountRequestSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  list: z.enum(['on', 'off']),
  enabled: z.boolean(),
});
export type AdminSetFeatureAccountRequest = z.infer<typeof AdminSetFeatureAccountRequestSchema>;

/** APP-INTENT-PLAN AD8: runs where owners asked the site to do something (a store, bookings), by what happened. */
export interface AdminFeatureDemandRow {
  feature: string;
  /** `ready`, `needs_plan`, `needs_beta` (no `apps` flag) or `not_built`. */
  status: string;
  /** `added`, `missed` (ready and asked for, not set up), `offered` (a chip) or `told` (the honest line). */
  outcome: string;
  runs: number;
  /** Distinct accounts: the demand count. */
  owners: number;
}

/** A run worth a look (CHAT-BUILDER-PLAN Y1.4–Y1.5). Opening its chat is an audited read. */
export interface AdminQualityRun {
  id: string;
  sessionId: string;
  email: string;
  queuedAt: string;
  lane: string | null;
  outcome: string | null;
  corrected: boolean;
  seconds: number | null;
  costUsd: number;
  requests: number;
  why: 'failed' | 'cut_off' | 'partly_done' | 'corrected' | 'slowest' | 'priciest';
}

export interface AdminQualityReport {
  from: string;
  to: string;
  totals: AdminQualityRow;
  byLane: AdminQualityRow[];
  byDay: AdminQualityRow[];
  /** Model calls per first build (a project's first build-lane run), and how many first builds that is. */
  firstBuildCalls: number | null;
  firstBuilds: number;
  /** PRODUCT-REVIEW §2.4: `edit_files` calls and how many failed, by reason (text not found, the build broke…). Above
   * ~3% "text not found" is when a fast apply model is worth trying. */
  edits: { calls: number; failed: number; byCode: { code: string; calls: number }[] };
  /** BUILDER-QUALITY-PLAN BQ1.7: `write_files` calls and how many the build gate refused, by reason. Target: under 25%
   * refused, from 59% (2026-10-17). */
  writes: { calls: number; failed: number; byCode: { code: string; calls: number }[] };
  hosts: AdminHostRow[];
  /** APP-INTENT-PLAN AD8: "asked for X, didn't get it". */
  features: AdminFeatureDemandRow[];
  /** Y1.5: failed, cut off, partly done and corrected runs: the week's review list. */
  review: AdminQualityRun[];
  slowest: AdminQualityRun[];
  priciest: AdminQualityRun[];
}

export interface AdminQueueStats {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  workers: number;
}

export interface AdminSystem {
  checks: { name: string; ok: boolean; detail: string | null }[];
  queues: AdminQueueStats[];
  config: Record<string, string | number | boolean | null>;
}

// ---------------------------------------------------------------------------------------------------------------
// Re-engagement (RE-ENGAGEMENT-PLAN): personal emails, drop-offs and the automatic reminders' numbers

/** RE9: a personal email to one owner, written in the admin. Placeholders are filled on the server. */
export const AdminSendEmailRequestSchema = z.object({
  /** "Talha from OrngPages": the name the email comes from (the address is `PERSONAL_EMAIL_FROM`). */
  fromName: z.string().trim().min(2).max(70),
  /** "co-founder": fills `{role}` ("I'm Talha, co-founder of OrngPages"). */
  role: z.string().trim().min(2).max(60),
  subject: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(10_000),
  /** The site it's about: fills `{project}` and `{site_link}`, and links the email to the site. */
  projectId: z.uuid().nullable().default(null),
  /** Shows the site's screenshot under the text (when it has one). */
  includeScreenshot: z.boolean().default(false),
});
export type AdminSendEmailRequest = z.infer<typeof AdminSendEmailRequestSchema>;

/** Every message `engagement_sends` holds: `admin` is a personal email, the others automatic reminders. */
export type AdminEmailRule = 're1' | 're2' | 're3' | 're4' | 're5' | 're6' | 'admin';

export const ADMIN_EMAIL_RULE_LABELS: Record<AdminEmailRule, string> = {
  re1: 'Verify reminder',
  re2: 'No site yet',
  re3: 'Ready to publish',
  re4: 'Monthly report',
  re5: 'Milestone',
  re6: 'Plan ended',
  admin: 'Personal',
};

export interface AdminUserEmail {
  id: string;
  rule: AdminEmailRule;
  step: number;
  subject: string;
  /** A personal email's text, as sent (placeholders filled). */
  body: string | null;
  fromName: string | null;
  projectId: string | null;
  projectName: string | null;
  /** Counted, not sent: the owner was in that reminder's holdout. */
  holdout: boolean;
  sentAt: string;
  clickedAt: string | null;
}

export interface AdminUserEmails {
  items: AdminUserEmail[];
  /** Where personal emails come from; null when `PERSONAL_EMAIL_FROM` isn't set and sending is refused. */
  personalFrom: string | null;
  /** The owner turned off reminders (personal emails still go, with a note in the admin). */
  optedOutAt: string | null;
}

/** RE9.4: the compose box's starting points. */
export interface PersonalEmailStarter {
  id: string;
  label: string;
  subject: string;
  body: string;
}

export const PERSONAL_EMAIL_STARTERS: PersonalEmailStarter[] = [
  {
    id: 'what-stopped-you',
    label: 'What stopped you?',
    subject: '{project}: anything I can help with?',
    body: `Hi {name},

I'm {sender}, {role} of ${PRODUCT_NAME}. I noticed you built {project} but haven't put it online yet, and I wanted to ask you personally: did something get in the way?

Just hit reply, even a one-line answer helps. I read every message myself, and I'm happy to help you get it live.

{sender}, {role} of ${PRODUCT_NAME}`,
  },
  {
    id: 'need-a-hand',
    label: 'Need a hand publishing?',
    subject: '{project} is almost ready',
    body: `Hi {name},

{sender} here, {role} of ${PRODUCT_NAME}. {project} looks ready to go live, and I'd love to see it online. If anything about publishing or connecting your own domain is unclear, reply and I'll walk you through it myself.

You can pick it up here: {site_link}

{sender}, {role} of ${PRODUCT_NAME}`,
  },
  {
    id: 'thanks',
    label: 'Thanks for trying us',
    subject: `Thanks for trying ${PRODUCT_NAME}`,
    body: `Hi {name},

I'm {sender}, {role} of ${PRODUCT_NAME}. Thanks for giving us a try. We're a small team, so honest feedback means a lot: what were you hoping it would do, and where did it fall short?

Just hit reply. I read every message myself.

{sender}, {role} of ${PRODUCT_NAME}`,
  },
  { id: 'blank', label: 'Blank', subject: '', body: '' },
];

export interface PersonalEmailValues {
  /** The owner's first name, or "there". */
  name: string;
  /** The site's name, or "your site". */
  project: string;
  /** The live site, or its builder when it isn't live. */
  site_link: string;
  /** The sender's own name, from "Talha from OrngPages". */
  sender: string;
  /** Their role, as typed ("co-founder"). */
  role: string;
}

/** The sender's own name: "Talha" from "Talha from OrngPages". */
export function senderFirstName(fromName: string): string {
  return fromName.split(/\s+from\s+/i)[0]!.trim() || fromName.trim();
}

/** Fills `{name}`, `{project}`, `{site_link}`, `{sender}` and `{role}`; anything else in braces stays as typed. The admin's
 * preview and the server use this same function, so what was previewed is what's sent. */
export function fillPersonalEmail(text: string, values: PersonalEmailValues): string {
  return text.replaceAll(/\{(name|project|site_link|sender|role)\}/g, (_match, key: string) => {
    return values[key as keyof PersonalEmailValues];
  });
}

/** RE10: the stages where owners stop. */
export const AdminDropOffStageSchema = z.enum(['built', 'no_site', 'unverified', 'quiet']);
export type AdminDropOffStage = z.infer<typeof AdminDropOffStageSchema>;

export const ADMIN_DROP_OFF_STAGES: { value: AdminDropOffStage; label: string; hint: string }[] = [
  {
    value: 'built',
    label: 'Built, not published',
    hint: 'A first build finished; never put online.',
  },
  {
    value: 'no_site',
    label: 'Verified, no site',
    hint: 'Confirmed their email; no site built yet.',
  },
  { value: 'unverified', label: 'Not verified', hint: 'Signed up; never confirmed their email.' },
  { value: 'quiet', label: 'Live, gone quiet', hint: 'Has a live site; no sign-in for 30 days.' },
];

export const AdminDropOffsQuerySchema = AdminPageQuerySchema.extend({
  stage: AdminDropOffStageSchema.default('built'),
});
export type AdminDropOffsQuery = z.infer<typeof AdminDropOffsQuerySchema>;

export interface AdminDropOffRow {
  /** User id, or user and project for the `built` stage (one row per site). */
  id: string;
  userId: string;
  email: string;
  name: string | null;
  signedUpAt: string;
  lastActiveAt: string | null;
  projectId: string | null;
  projectName: string | null;
  thumbnailUrl: string | null;
  /** What `{site_link}` becomes: the live site, or its builder when it isn't live. */
  siteUrl: string | null;
  /** When they reached this stage (built, verified, signed up, or last active). */
  since: string;
  lastEmailAt: string | null;
  lastEmailRule: AdminEmailRule | null;
  optedOut: boolean;
}

/** RE8: one rule's numbers. `outcome` is what the rule is for: published (re3), built a site (re2), verified (re1)
 * or came back (the others), within 7 days of the email (or of when it would have gone, for the holdout). */
export interface AdminEngagementRuleStats {
  rule: AdminEmailRule;
  label: string;
  outcome: string;
  sent: number;
  clicked: number;
  sentOutcome: number;
  heldOut: number;
  heldOutOutcome: number;
}

export interface AdminEngagementReport {
  /** Since when (the last 90 days). */
  from: string;
  rules: AdminEngagementRuleStats[];
  /** Personal emails sent (their links aren't counted: they're plain links, like any email from a person). */
  personal: { sent: number };
  /** Reminders only go out once their sender is set (`ENGAGEMENT_EMAIL_FROM`). */
  automaticEnabled: boolean;
  personalFrom: string | null;
}

/** SECURITY-FIXES-PLAN SF1.3: one thing the scam check noticed, in words our team reads. */
export interface AdminSafetySignal {
  kind: 'brand' | 'field' | 'wording' | 'link' | 'context' | 'report';
  strength: 'strong' | 'weak' | 'context';
  detail: string;
}

/** SF1.7: a site the scam check held or blocked, waiting for our decision (or, in report mode, one it would have). */
export interface AdminHeldSite {
  reviewId: string;
  projectId: string;
  projectName: string;
  slug: string;
  host: string;
  ownerEmail: string;
  userId: string;
  contentVersion: number;
  verdict: 'hold' | 'block';
  /** `report`: only logged (SAFETY_CHECK_MODE=report); nothing was held. */
  mode: 'report' | 'enforce';
  /** `publish`: the check at publish; `report`: a visitor's report on a site the check had flagged (SF2.4). */
  source: 'publish' | 'report';
  signals: AdminSafetySignal[];
  aiVerdict: 'business' | 'likely_scam' | null;
  aiReason: string | null;
  /** The site's current draft (the address works for 12 hours). */
  previewUrl: string | null;
  /** The live site, when one is up. */
  liveUrl: string | null;
  createdAt: string;
}

/** SF2.3: the open reports about one site, grouped. */
export interface AdminAbuseReportRow {
  host: string;
  projectId: string | null;
  projectName: string | null;
  ownerEmail: string | null;
  reasons: string[];
  /** The newest few, newest first. */
  details: { reason: string; text: string; email: string | null; at: string }[];
  count: number;
  /** Different visitor networks in the last day. */
  visitorsToday: number;
  firstAt: string;
  lastAt: string;
}
export * from './ai-settings';
