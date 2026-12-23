import { ACCOUNT_FEATURE_IDS, ACCOUNT_FEATURES } from '@repo/shared';
import {
  type AdminAiSettingsResponse,
  type AdminAuditRow,
  type AdminFeatureRow,
  type AdminMe,
  type AdminMeta,
  type AdminPage,
  type AdminQualityReport,
  type AdminQualityRow,
  type AdminQualityRun,
  type AdminRun,
  type AdminSystem,
  type AdminTokenTotals,
  type AdminUsageReport,
  PAGES_AI_SETTINGS,
} from '@repo/shared/admin';
import type { Answers } from './harness';

/** Made-up answers for the core admin's pages, typed as the API's, so a changed response fails the typecheck here. */
export const AT = '2026-12-01T10:00:00.000Z';
export const USER_ID = '00000000-0000-4000-8000-000000000001';
export const PROJECT_ID = '00000000-0000-4000-8000-000000000002';
export const CHAT_ID = '00000000-0000-4000-8000-000000000003';

export const page = <T>(...items: T[]): AdminPage<T> => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 50,
});

const me: AdminMe = { email: 'team@example.com', expiresAt: AT };
const meta: AdminMeta = {
  appEnv: 'dev',
  nodeEnv: 'test',
  database: 'test',
  billingMode: 'off',
  appUrl: 'http://app.example.com',
  apiUrl: 'http://api.example.com',
  rootDomain: 'example.com',
  bullBoardUrl: null,
};

export const run: AdminRun = {
  id: 'run-1',
  userId: USER_ID,
  email: 'owner@example.com',
  projectId: PROJECT_ID,
  projectName: 'Pool care',
  sessionId: CHAT_ID,
  status: 'COMPLETED',
  lane: 'build',
  model: 'vendor/model',
  inputTokens: 1000,
  outputTokens: 200,
  cachedTokens: 500,
  costUsd: 0.02,
  creditAction: 'build',
  creditsMicros: 20_000,
  creditStatus: 'charged',
  error: null,
  impersonationId: null,
  queuedAt: AT,
  finishedAt: AT,
  outcome: 'done',
  corrected: false,
  requests: [{ title: 'Add hours', status: 'done' }],
};

export const auditRow: AdminAuditRow = {
  id: 'audit-1',
  action: 'user.update',
  targetType: 'user',
  targetId: USER_ID,
  reason: 'Asked us',
  before: { name: 'A' },
  after: { name: 'B' },
  ip: '192.0.2.1',
  createdAt: AT,
};

const tokens: AdminTokenTotals = {
  calls: 3,
  inputTokens: 1000,
  outputTokens: 200,
  cachedTokens: 500,
  costUsd: 0.02,
};
const noTokens: AdminTokenTotals = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  costUsd: 0,
};

const usage: AdminUsageReport = {
  from: '2026-11-02',
  to: '2026-12-01',
  totals: tokens,
  byDay: [{ ...tokens, day: '2026-12-01' }],
  byModel: [{ ...tokens, model: 'vendor/model' }],
  byPurpose: [{ ...tokens, purpose: 'agent' }],
  byLane: [{ lane: 'build', runs: 1, costUsd: 0.02, creditsMicros: 20_000 }],
  topUsers: [{ ...tokens, userId: USER_ID, email: 'owner@example.com' }],
  credits: [
    {
      action: 'build',
      plan: 'pro',
      runs: 1,
      charged: 1,
      creditsMicros: 20_000,
      overflowMicros: 0,
      costUsd: 0.02,
      revenueUsd: 0.04,
      costShare: 0.5,
      nearCeiling: 0,
    },
  ],
  priceDrift: [
    { model: 'vendor/model', host: 'host', calls: 3, billedUsd: 0.02, estimatedUsd: 0.02 },
  ],
  freePlanCostUsd: 0.01,
  netPerCreditUsd: 0.02,
};
const noUsage: AdminUsageReport = {
  ...usage,
  totals: noTokens,
  byDay: [],
  byModel: [],
  byPurpose: [],
  byLane: [],
  topUsers: [],
  credits: [],
  priceDrift: [],
  freePlanCostUsd: 0,
};

const qualityRow = (key: string): AdminQualityRow => ({
  key,
  runs: 4,
  changeRuns: 3,
  done: 2,
  partlyDone: 1,
  failed: 0,
  cutOff: 0,
  corrected: 1,
  firstTryRate: 0.5,
  firstChangeP50Ms: 20_000,
  firstChangeP90Ms: 40_000,
  stepP50Ms: 5_000,
  stepP90Ms: 9_000,
  ttftP50Ms: 900,
  ttftP90Ms: 1_800,
  costPerDoneUsd: 0.03,
  callsPerRun: 2.5,
});
const noQualityRow = (key: string): AdminQualityRow => ({
  key,
  runs: 0,
  changeRuns: 0,
  done: 0,
  partlyDone: 0,
  failed: 0,
  cutOff: 0,
  corrected: 0,
  firstTryRate: null,
  firstChangeP50Ms: null,
  firstChangeP90Ms: null,
  stepP50Ms: null,
  stepP90Ms: null,
  ttftP50Ms: null,
  ttftP90Ms: null,
  costPerDoneUsd: null,
  callsPerRun: null,
});
const qualityRun = (why: AdminQualityRun['why']): AdminQualityRun => ({
  id: `run-${why}`,
  sessionId: CHAT_ID,
  email: 'owner@example.com',
  queuedAt: AT,
  lane: 'build',
  outcome: 'partly_done',
  corrected: false,
  seconds: 40,
  costUsd: 0.02,
  requests: 2,
  why,
});

const quality: AdminQualityReport = {
  from: '2026-11-25',
  to: '2026-12-01',
  totals: qualityRow('all'),
  byLane: [qualityRow('build'), qualityRow('quick')],
  byDay: [qualityRow('2026-12-01')],
  firstBuildCalls: 3,
  firstBuilds: 1,
  edits: { calls: 10, failed: 1, byCode: [{ code: 'NOT_FOUND', calls: 1 }] },
  writes: { calls: 10, failed: 2, byCode: [{ code: 'BUILD_FAILED', calls: 2 }] },
  hosts: [
    {
      host: 'host',
      model: 'vendor/model',
      calls: 3,
      ttftP50Ms: 900,
      ttftP90Ms: 1_800,
      stepP50Ms: 5_000,
      stepP90Ms: 9_000,
      costUsd: 0.02,
      billedUsd: null,
    },
  ],
  features: [{ feature: 'store', status: 'not_built', outcome: 'told', runs: 1, owners: 1 }],
  review: [qualityRun('partly_done')],
  slowest: [qualityRun('slowest')],
  priciest: [qualityRun('priciest')],
};
const noQuality: AdminQualityReport = {
  ...quality,
  totals: noQualityRow('all'),
  byLane: [],
  byDay: [],
  firstBuildCalls: null,
  firstBuilds: 0,
  edits: { calls: 0, failed: 0, byCode: [] },
  writes: { calls: 0, failed: 0, byCode: [] },
  hosts: [],
  features: [],
  review: [],
  slowest: [],
  priciest: [],
};

const system: AdminSystem = {
  checks: [
    { name: 'Database', ok: true, detail: null },
    { name: 'Queue', ok: false, detail: 'No worker' },
  ],
  queues: [{ name: 'agent', waiting: 0, active: 1, delayed: 0, failed: 2, workers: 1 }],
  config: { APP_ENV: 'dev', LIMIT: 3, SWITCH: false, NOTHING: null },
};

const features: AdminFeatureRow[] = ACCOUNT_FEATURE_IDS.map((id) => ({
  id,
  name: ACCOUNT_FEATURES[id].name,
  description: ACCOUNT_FEATURES[id].description,
  everyone: ACCOUNT_FEATURES[id].defaultForEveryone,
  updatedAt: null,
  on: [{ id: USER_ID, email: 'owner@example.com', name: null }],
  off: [],
}));

export const aiSettings = (
  catalog: AdminAiSettingsResponse['catalog'],
): AdminAiSettingsResponse => ({
  catalog,
  settings: catalog.settings.map((setting, index) => ({
    key: setting.key,
    value: setting.kind === 'switch' ? 'true' : '1',
    defaultValue: setting.kind === 'switch' ? 'true' : '1',
    overridden: index === 0,
    updatedAt: null,
  })),
  envOnly: catalog.envOnly.map((key) => ({ key, value: 'x' })),
});

export const coreAnswers: Answers = {
  '/me': me,
  '/meta': meta,
  '/ai-settings': aiSettings(PAGES_AI_SETTINGS),
  '/features': features,
  '/usage': usage,
  '/quality': quality,
  '/runs': page(run),
  '/audit': page(auditRow),
  '/system': system,
};

/** The same pages on an install where nothing has happened yet. */
export const coreEmpty: Answers = {
  '/features': features.map((row) => Object.assign({}, row, { on: [], off: [] })),
  '/usage': noUsage,
  '/quality': noQuality,
  '/runs': page(),
  '/audit': page(),
  '/system': { checks: [], queues: [], config: {} } satisfies AdminSystem,
};

export const CORE_PAGES = [
  { path: '/ai-settings' },
  { path: '/features' },
  { path: '/usage' },
  { path: '/quality' },
  { path: '/runs' },
  { path: '/audit' },
  { path: '/system' },
];
