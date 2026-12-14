import { z } from 'zod';
import { type AccountProduct, AccountProductSchema } from '../auth';

/**
 * AI-SETTINGS-PLAN AM1: the AI settings our team changes in the admin, live and audited. The env files keep every value
 * as its default (all required, no code defaults); an admin value overrides it until Reset. API keys never come here.
 */
export type AiSettingKind = 'model' | 'effort' | 'switch' | 'whole' | 'decimal';

export const AI_SETTING_GROUPS = [
  {
    id: 'fast',
    title: 'Fast (the default)',
    help: 'The models every turn uses unless the owner picks Capable.',
  },
  {
    id: 'capable',
    title: 'Capable',
    help: 'Chat, build and planner calls when the owner picks Capable in the chat.',
  },
  {
    id: 'other',
    title: 'Other models',
    help: 'Titles and routing, images and the visual check.',
  },
  {
    id: 'effort',
    title: 'Reasoning effort',
    help: 'How hard each lane thinks. none reaches a must-reason model as low.',
  },
  { id: 'switches', title: 'Switches', help: 'Parts of the build that can be turned off.' },
  { id: 'limits', title: 'Limits', help: 'Steps, context and when a chat is compacted.' },
  {
    id: 'app',
    title: 'AI in owners’ apps',
    help: 'useAI, app/ai.json and AI keys, paid from the owner’s credits.',
  },
] as const;
export type AiSettingGroup = (typeof AI_SETTING_GROUPS)[number]['id'];

/** A heading on the AI settings page, over the settings of one `group`. */
export interface AiSettingGroupDef {
  id: string;
  title: string;
  help: string;
}

export interface AiSettingDef {
  key: string;
  /** A group of its product's catalog. */
  group: string;
  label: string;
  help: string;
  kind: AiSettingKind;
  /** A fallback model may be `none` (no fallback). */
  allowsNone?: boolean;
  min?: number;
  max?: number;
  /** The backend env group the key belongs to (`ai` when absent): the value is checked and laid over that group. */
  envGroup?: string;
}

/** A tab of the AI settings page: some of the catalog's groups, or the env-only list (`env: true`). */
export interface AiSettingTab {
  id: string;
  label: string;
  groups: string[];
  env?: boolean;
}

/**
 * One product's AI settings page (you, 2026-12-14: each product's settings on its own page in the admin). The core
 * has OrngPages' (`PAGES_AI_SETTINGS`); an edition registers another product's in its backend
 * (`registerAiSettings`), and the page draws whatever the API returns.
 */
export interface AiSettingsCatalog {
  product: AccountProduct;
  tabs: AiSettingTab[];
  groups: AiSettingGroupDef[];
  settings: readonly AiSettingDef[];
  /** Shown read-only on the env tab. */
  envOnly: readonly string[];
  /** What the env tab says about them. */
  envOnlyNote: string;
}

const model = (
  key: string,
  group: AiSettingGroup,
  label: string,
  help: string,
  allowsNone = false,
): AiSettingDef => ({
  key,
  group,
  label,
  help,
  kind: 'model',
  ...(allowsNone ? { allowsNone } : {}),
});
const effort = (key: string, label: string, help: string): AiSettingDef => ({
  key,
  group: 'effort',
  label,
  help,
  kind: 'effort',
});
const toggle = (key: string, group: AiSettingGroup, label: string, help: string): AiSettingDef => ({
  key,
  group,
  label,
  help,
  kind: 'switch',
});
const whole = (
  key: string,
  group: AiSettingGroup,
  label: string,
  help: string,
  min = 1,
  max = 10_000_000,
): AiSettingDef => ({ key, group, label, help, kind: 'whole', min, max });
const decimal = (
  key: string,
  group: AiSettingGroup,
  label: string,
  help: string,
  min: number,
  max: number,
): AiSettingDef => ({ key, group, label, help, kind: 'decimal', min, max });

export const AI_SETTINGS: readonly AiSettingDef[] = [
  model('AI_MODEL_CHAT', 'fast', 'Chat', 'Pointed edits, text, colours, questions, leads.'),
  model(
    'AI_MODEL_CHAT_FALLBACK',
    'fast',
    'Chat fallback',
    'When the chat model is busy. none: no fallback.',
    true,
  ),
  model('AI_MODEL_BUILD', 'fast', 'Build', 'Redesigns, new pages and sections.'),
  model(
    'AI_MODEL_BUILD_FALLBACK',
    'fast',
    'Build fallback',
    'When the build model is busy. none: no fallback.',
    true,
  ),
  model('AI_MODEL_PLANNER', 'fast', 'Planner', "Writes the first build's plan and brief."),
  model('AI_MODEL_CAPABLE', 'capable', 'Capable', 'Chat, build and planner calls on Capable.'),
  model(
    'AI_MODEL_CAPABLE_FALLBACK',
    'capable',
    'Capable fallback',
    'When the Capable model is busy. none: no fallback.',
    true,
  ),
  model('AI_MODEL_UTILITY', 'other', 'Utility', 'The router, chat titles and summaries.'),
  model(
    'AI_MODEL_VISION',
    'other',
    'Vision',
    "Turns with images when the text model can't see them.",
  ),
  model('AI_MODEL_REVIEW', 'other', 'Visual review', "The visual check's reviewer."),
  effort('AI_REASONING_EFFORT', 'Chat', 'The chat lanes.'),
  effort('AI_REASONING_EFFORT_BUILD', 'Build', 'Design work.'),
  effort('AI_REASONING_EFFORT_UTILITY', 'Utility', 'Routing, titles, summaries.'),
  effort('AI_REASONING_EFFORT_APP', 'Apps', 'AI inside owners’ apps.'),
  toggle(
    'AI_MODEL_CHAT_VISION',
    'switches',
    'Chat model sees images',
    'Off: attachments are described in text.',
  ),
  toggle(
    'AI_VISUAL_REVIEW',
    'switches',
    'Visual check',
    'After design work, one fix pass from screenshots.',
  ),
  toggle(
    'AI_PLANNER',
    'switches',
    'Planner',
    'A first build starts from a plan shown to the owner.',
  ),
  toggle('AI_DESIGN_PACKS', 'switches', 'Design packs', 'A first build starts from a design pack.'),
  toggle(
    'AI_AUTO_SWITCH',
    'switches',
    'Auto switch to build',
    'The chat lanes hand over to the build lane by themselves.',
  ),
  toggle(
    'AI_PROVIDER_ROUTING',
    'switches',
    'Provider routing',
    'Fast, full-precision hosts that keep no data. Off if a new model has none.',
  ),
  whole(
    'AI_MAX_STEPS',
    'limits',
    'Steps per turn',
    'Model calls in one turn, retries included.',
    1,
    200,
  ),
  decimal(
    'AI_COMPACT_AT',
    'limits',
    'Compact at',
    'Compact a chat past this share of the input budget (0.2 to 0.95).',
    0.2,
    0.95,
  ),
  whole(
    'AI_MAX_INPUT_TOKENS',
    'limits',
    'Input tokens',
    "One call's input at most.",
    1_000,
    2_000_000,
  ),
  whole(
    'AI_MAX_INPUT_TOKENS_BUILD',
    'limits',
    'Input tokens, build',
    "The build lane's cap.",
    1_000,
    2_000_000,
  ),
  toggle(
    'AI_APP_ENABLED',
    'app',
    'AI in apps',
    "Off: the AI capability isn't offered and both doors answer 404.",
  ),
  model('AI_MODEL_APP', 'app', 'Model', 'Text and images.'),
  whole(
    'AI_APP_MAX_OUTPUT_TOKENS',
    'app',
    'Answer tokens',
    "One call's answer at most.",
    1,
    200_000,
  ),
  whole(
    'AI_APP_MAX_INPUT_CHARS',
    'app',
    'Input characters',
    "All of one call's text input.",
    1,
    2_000_000,
  ),
  decimal(
    'AI_APP_MIN_CREDITS',
    'app',
    'Credits to start',
    'A call starts only with at least this many credits.',
    0.0001,
    1_000,
  ),
  whole('AI_APP_KEY_RPM', 'app', 'Calls a minute per key', 'Per AI key.', 1, 100_000),
  whole(
    'AI_APP_VISITOR_PER_MINUTE',
    'app',
    'Calls a minute per visitor',
    'Per site visitor.',
    1,
    100_000,
  ),
  whole(
    'AI_APP_VISITOR_PER_DAY',
    'app',
    'Calls a day per visitor',
    'When app/ai.json sets none.',
    1,
    1_000_000,
  ),
  decimal(
    'AI_APP_DAILY_COST_LIMIT_USD',
    'app',
    'Daily cost per account (USD)',
    "Apps and keys, apart from the builder's own limit.",
    0.01,
    100_000,
  ),
  whole('AI_APP_KEYS_PER_PROJECT', 'app', 'Keys per project', 'Live secret keys.', 1, 1_000),
];

export const AI_SETTING_KEYS: readonly string[] = AI_SETTINGS.map((setting) => setting.key);

/**
 * AM0.1 (you, 2026-12-08): env only, shown read-only. A test switch that would script every reply, and per-machine
 * plumbing.
 */
export const AI_ENV_ONLY_KEYS = [
  'AI_FAKE_MODEL',
  'AGENT_WORKER_CONCURRENCY',
  'AGENT_RUN_STREAM_TTL_SECONDS',
  'AI_CONTEXT_WINDOW_OVERRIDE',
] as const;

/** The core's catalog: the builder's settings. */
export const PAGES_AI_SETTINGS: AiSettingsCatalog = {
  product: 'pages',
  tabs: [
    { id: 'models', label: 'Models', groups: ['fast', 'capable', 'other'] },
    { id: 'effort', label: 'Reasoning', groups: ['effort'] },
    { id: 'switches', label: 'Switches', groups: ['switches'] },
    { id: 'limits', label: 'Limits', groups: ['limits'] },
    { id: 'app', label: 'AI in apps', groups: ['app'] },
    { id: 'env', label: 'Env only', groups: [], env: true },
  ],
  groups: [...AI_SETTING_GROUPS],
  settings: AI_SETTINGS,
  envOnly: AI_ENV_ONLY_KEYS,
  envOnlyNote:
    'Changed by editing the env file and deploying: a test switch and per-server plumbing. API keys are never shown.',
};

/** An empty effort can't be set: the env reads an empty value as missing. */
export const AI_EFFORTS = ['none', 'low', 'medium', 'high'] as const;

/** The admin's platform_settings key for an AI setting. */
export const aiSettingKey = (key: string): string => `ai.${key}`;

export interface AdminAiSettingRow {
  key: string;
  /** What runs now: the admin's value, else the env's. */
  value: string;
  /** The env file's value: what Reset goes back to. */
  defaultValue: string;
  overridden: boolean;
  updatedAt: string | null;
}

export interface AdminAiSettingsResponse {
  /** What the page draws: the product's tabs, groups and settings. */
  catalog: AiSettingsCatalog;
  settings: AdminAiSettingRow[];
  envOnly: { key: string; value: string }[];
}

export const AdminAiSettingsQuerySchema = z.object({
  product: AccountProductSchema.default('pages'),
});

export const AdminSetAiSettingRequestSchema = z.object({
  value: z.string().trim().max(200),
  /** Kept in the audit log with the change. */
  reason: z.string().trim().max(500).default(''),
});
export type AdminSetAiSettingRequest = z.input<typeof AdminSetAiSettingRequestSchema>;

export const AdminResetAiSettingRequestSchema = z.object({
  reason: z.string().trim().max(500).default(''),
});
