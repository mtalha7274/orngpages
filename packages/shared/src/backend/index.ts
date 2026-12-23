import { z } from 'zod';

export * from './changes';

/**
 * EXTERNAL-BACKEND-PLAN: a project whose data, sign-in, files and server functions live in the owner's own Supabase
 * project. Where the pieces are, what the Supabase page and the connected AI see, and the requests behind them.
 */

/** A Supabase project's id. Its address is always built from it, never taken from input. */
export const SUPABASE_REF_RE = /^[a-z]{20}$/;
export const SupabaseRefSchema = z.string().regex(SUPABASE_REF_RE, 'Not a Supabase project id.');

/** Where a browser reaches a project: the one address its site may talk to. */
export function supabaseOrigin(ref: string): string {
  if (!SUPABASE_REF_RE.test(ref)) throw new Error('supabase.bad_ref');
  return `https://${ref}.supabase.co`;
}

export function supabaseDashboardUrl(ref: string, path = ''): string {
  if (!SUPABASE_REF_RE.test(ref)) throw new Error('supabase.bad_ref');
  return `https://supabase.com/dashboard/project/${ref}${path}`;
}

/** EB0.8: what an owner's own Supabase does in place of ours. Lists the owner edits stay with us. */
export const SUPABASE_CAPABILITIES: ReadonlySet<string> = new Set(['users', 'files']);

/** What Supabase calls "no charge until you go live": said before connecting and before publishing. */
export const SUPABASE_PRICING_URL = 'https://supabase.com/pricing';

// ---------------------------------------------------------------------------------------------------------------
// The Supabase page
// ---------------------------------------------------------------------------------------------------------------

/**
 * `starting`: Supabase is setting the project up (or waking it). `revoked`: the owner's approval ended.
 * `unreachable`: Supabase isn't answering. `gone`: the project was deleted there. `failed`: it never started.
 */
export const BACKEND_STATUSES = [
  'starting',
  'ready',
  'paused',
  'revoked',
  'unreachable',
  'gone',
  'failed',
] as const;
export const BackendStatusSchema = z.enum(BACKEND_STATUSES);
export type BackendStatus = z.infer<typeof BackendStatusSchema>;

/** The states in which the owner may choose another Supabase project without disconnecting first. */
export const REPLACEABLE_BACKEND_STATUSES: readonly BackendStatus[] = ['gone', 'failed'];

export const BackendConnectionSchema = z.object({
  id: z.uuid(),
  organizationName: z.string(),
  organizationSlug: z.string(),
  /** `revoked`: the owner approves again before we can use it. */
  status: z.enum(['ok', 'revoked']),
});
export type BackendConnection = z.infer<typeof BackendConnectionSchema>;

export const ConnectedBackendSchema = z.object({
  kind: z.literal('supabase'),
  ref: SupabaseRefSchema,
  name: z.string(),
  region: z.string().nullable(),
  regionLabel: z.string().nullable(),
  organizationName: z.string().nullable(),
  status: BackendStatusSchema,
  /** On Supabase's free plan: it pauses after a quiet week. Null until we know. */
  freePlan: z.boolean().nullable(),
  dashboardUrl: z.url(),
  /** The owner's other projects on the same Supabase project (owner only). */
  sharedWith: z.array(z.object({ id: z.uuid(), name: z.string() })),
  lastCheckedAt: z.string().nullable(),
  /** Plain words for the owner about the last problem. */
  problem: z.string().nullable(),
  connectedAt: z.string(),
});
export type ConnectedBackend = z.infer<typeof ConnectedBackendSchema>;

/** `GET /projects/:projectId/backend`. */
export const ProjectBackendStateSchema = z.object({
  /** This server has a Supabase app, and the project's owner has the feature. */
  available: z.boolean(),
  /** The person asking may connect, change and disconnect. */
  canManage: z.boolean(),
  /** Why this project can't use Supabase (EB0.9), in plain words. */
  blocked: z.string().nullable(),
  /** The owner's approved Supabase organizations (owner only). */
  connections: z.array(BackendConnectionSchema),
  backend: ConnectedBackendSchema.nullable(),
});
export type ProjectBackendState = z.infer<typeof ProjectBackendStateSchema>;

/** Where a connect started, so the last page knows what to say (EB5.5). */
export const BackendReturnToSchema = z.enum(['dashboard', 'ai']);
export type BackendReturnTo = z.infer<typeof BackendReturnToSchema>;

/**
 * EB6.8, `GET /integrations/supabase`: the account's approved organizations, before there is a project (the first
 * steps after sign-up). `POST /integrations/supabase/connect` starts an approval that belongs to no project.
 */
export const SupabaseAccountSchema = z.object({
  /** This server has a Supabase app, and the account has the feature. */
  available: z.boolean(),
  connections: z.array(BackendConnectionSchema),
});
export type SupabaseAccount = z.infer<typeof SupabaseAccountSchema>;

/** `POST /projects/:projectId/backend/connect`: where to send the owner. */
export const StartBackendConnectSchema = z
  .object({ returnTo: BackendReturnToSchema.default('dashboard') })
  .strict();
export type StartBackendConnect = z.infer<typeof StartBackendConnectSchema>;
export interface BackendConnectStart {
  url: string;
}

/** The page Supabase sends the owner back to (registered in the OAuth app). */
export const SUPABASE_CALLBACK_PATH = '/connect/supabase/callback';

/** `POST /integrations/supabase/callback`: what Supabase put in the address. */
export const FinishBackendConnectSchema = z
  .object({
    state: z.string().min(20).max(200),
    code: z.string().min(1).max(2_000).optional(),
    error: z.string().max(200).optional(),
  })
  .strict();
export type FinishBackendConnect = z.infer<typeof FinishBackendConnectSchema>;
export interface BackendConnectResult {
  /** Null for an approval that started before there was a project (`onboarding`). */
  projectId: string | null;
  returnTo: BackendReturnTo | 'onboarding';
  /** `cancelled`: the owner said no on Supabase's page; nothing changed. */
  outcome: 'connected' | 'cancelled';
}

/** The parts of the world Supabase groups its regions in; it picks the place inside. */
export const REGION_GROUPS = ['americas', 'emea', 'apac'] as const;
export type RegionGroup = (typeof REGION_GROUPS)[number];

export const SupabaseRegionSchema = z.object({
  /** `group:emea` lets Supabase pick inside it; `eu-central-1` is one place. */
  id: z.string().regex(/^(group:[a-z]+|[a-z]{2}-[a-z]+-\d)$/),
  label: z.string(),
  recommended: z.boolean(),
});
export type SupabaseRegion = z.infer<typeof SupabaseRegionSchema>;

/** `GET /projects/:projectId/backend/options?connectionId=`: a new project's regions, or the ones already there. */
export const BackendOptionsSchema = z.object({
  connectionId: z.uuid(),
  organizationName: z.string(),
  freePlan: z.boolean().nullable(),
  regions: z.array(SupabaseRegionSchema),
  projects: z.array(
    z.object({
      ref: SupabaseRefSchema,
      name: z.string(),
      regionLabel: z.string(),
      paused: z.boolean(),
      /** Names of the owner's other projects that already use it. */
      usedBy: z.array(z.string()),
    }),
  ),
});
export type BackendOptions = z.infer<typeof BackendOptionsSchema>;

/** `POST /projects/:projectId/backend`. */
export const ChooseBackendSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('new'),
      connectionId: z.uuid(),
      name: z.string().trim().min(1).max(60),
      region: SupabaseRegionSchema.shape.id,
    })
    .strict(),
  z
    .object({ mode: z.literal('existing'), connectionId: z.uuid(), ref: SupabaseRefSchema })
    .strict(),
]);
export type ChooseBackend = z.infer<typeof ChooseBackendSchema>;

/** The error `code`s the Supabase page turns into the one thing to do. */
export const BACKEND_ERROR = {
  UNAVAILABLE: 'BACKEND_UNAVAILABLE',
  BLOCKED: 'BACKEND_BLOCKED',
  STATE_EXPIRED: 'BACKEND_CONNECT_EXPIRED',
  RECONNECT: 'BACKEND_RECONNECT',
  /** Supabase's free plan: two active projects per person. */
  FREE_LIMIT: 'BACKEND_FREE_LIMIT',
  ALREADY: 'BACKEND_ALREADY_CONNECTED',
  NOT_CONNECTED: 'BACKEND_NOT_CONNECTED',
  SUPABASE_BUSY: 'BACKEND_SUPABASE_BUSY',
  SUPABASE_REFUSED: 'BACKEND_SUPABASE_REFUSED',
} as const;
export type BackendErrorCode = (typeof BACKEND_ERROR)[keyof typeof BACKEND_ERROR];

// ---------------------------------------------------------------------------------------------------------------
// The project's files
// ---------------------------------------------------------------------------------------------------------------

/**
 * EB3.1: what makes a project a Supabase project, for the code store, the build, the renderer and the export. Only the
 * platform writes it (once the Supabase project is up). Both values are public: they're in every visitor's browser.
 */
export const BACKEND_CONFIG_PATH = 'app/backend.json';
export const BackendConfigSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal('supabase'),
    ref: SupabaseRefSchema,
    publishableKey: z.string().regex(/^sb_publishable_[\w-]{10,200}$/),
  })
  .strict();
export type BackendConfig = z.infer<typeof BackendConfigSchema>;

export function backendConfigFile(ref: string, publishableKey: string): string {
  const config: BackendConfig = { version: 1, kind: 'supabase', ref, publishableKey };
  return `${JSON.stringify(BackendConfigSchema.parse(config), null, 2)}\n`;
}

/** Which backend's rules a project's code follows. */
export type BackendMode = 'built-in' | 'supabase';

/** The project's Supabase backend, from its files; null for a project on the built-in one (or an unreadable file). */
export function backendOf(files: ReadonlyMap<string, string>): BackendConfig | null {
  const raw = files.get(BACKEND_CONFIG_PATH);
  if (raw === undefined) return null;
  try {
    return BackendConfigSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

export function backendModeOf(files: ReadonlyMap<string, string>): BackendMode {
  return backendOf(files) ? 'supabase' : 'built-in';
}

/** The one Supabase package site code may import. */
export const SUPABASE_MODULE = '@supabase/supabase-js';
/** The generated client: `import { supabase } from '@/lib/supabase'`. */
export const SUPABASE_CLIENT_PATH = 'src/lib/supabase.ts';
/** The tables' types, generated after each database change. */
export const SUPABASE_TYPES_PATH = 'src/lib/database.types.ts';
export const SUPABASE_CONFIG_PATH = 'supabase/config.toml';
export const SUPABASE_MIGRATIONS_DIR = 'supabase/migrations/';
export const SUPABASE_FUNCTIONS_DIR = 'supabase/functions/';

/** A function's name: its folder, its address and its name on Supabase. `_shared` holds code functions share. */
export const FUNCTION_NAME_RE = /^[a-z][a-z0-9-]{0,47}$/;
export const FunctionNameSchema = z
  .string()
  .regex(FUNCTION_NAME_RE, 'Use lowercase letters, digits and dashes, starting with a letter.');
export const SHARED_FUNCTIONS_FOLDER = '_shared';
const FUNCTION_FILE_RE =
  /^supabase\/functions\/(_shared|[a-z][a-z0-9-]{0,47})\/((?:[A-Za-z0-9_-]+\/){0,3}[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.ts)$/;
const MIGRATION_FILE_RE = /^supabase\/migrations\/\d{14}_[a-z0-9_]{1,80}\.sql$/;

/** The files of the project's Supabase side a project may hold. */
export function isBackendFilePath(path: string): boolean {
  return (
    path === BACKEND_CONFIG_PATH ||
    path === SUPABASE_CONFIG_PATH ||
    MIGRATION_FILE_RE.test(path) ||
    FUNCTION_FILE_RE.test(path)
  );
}

/** The function a file belongs to (`_shared` included); null for any other file. */
export function functionOfPath(path: string): string | null {
  return FUNCTION_FILE_RE.exec(path)?.[1] ?? null;
}

/** Server code and SQL: kept with the project, never built into the site. */
export function isServerSidePath(path: string): boolean {
  return path.startsWith('supabase/');
}

/** Written only by the platform: the marker, the client, the types, Supabase's own config and the changes that ran. */
export function isBackendPlatformPath(path: string): boolean {
  return (
    path === BACKEND_CONFIG_PATH ||
    path === SUPABASE_CLIENT_PATH ||
    path === SUPABASE_TYPES_PATH ||
    path === SUPABASE_CONFIG_PATH ||
    path.startsWith(SUPABASE_MIGRATIONS_DIR)
  );
}

/** Undo and "Go back to this version" leave these as they are: the database isn't changed by them. */
export const BACKEND_UNDO_NOTE =
  'Database changes stay: undoing code never changes the Supabase database.';

/**
 * Supabase's all-access keys: a secret key, or the older JWT whose payload says `service_role` (base64url of those
 * letters reads one of three ways, by where they fall).
 */
const SECRET_KEY_RE =
  /\bsb_secret_[A-Za-z0-9_-]{8,}|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*(?:c2VydmljZV9yb2xl|NlcnZpY2Vfcm9sZ|zZXJ2aWNlX3JvbG)[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{10,}/;

export function holdsSupabaseSecret(source: string): boolean {
  return SECRET_KEY_RE.test(source);
}

/** EB6.2: what the daily check tells the owner of a live app, once per problem. */
export type BackendAlert =
  | { problem: 'paused' | 'gone'; name: string }
  | {
      problem: 'open';
      /** Each says what a stranger can read, in the owner's words. */
      lines: string[];
    };

export const BACKEND_ALERT_TITLES: Record<BackendAlert['problem'], string> = {
  paused: 'Your app’s database is paused',
  gone: 'Your app’s database is gone',
  open: 'Your app’s data is open to anyone',
};

export function backendAlertText({
  problem,
  name,
}: Extract<BackendAlert, { name: string }>): string {
  return problem === 'paused'
    ? `Supabase paused “${name}” after a quiet week, so sign-in and saved data don’t work on your live app. Wake it up under Integrations.`
    : `The Supabase project “${name}” was deleted or moved, so sign-in and saved data don’t work on your live app.`;
}
