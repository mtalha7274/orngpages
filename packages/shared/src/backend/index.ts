import { z } from 'zod';

/**
 * EXTERNAL-BACKEND-PLAN: a project whose data, sign-in, files and server functions live in the owner's own Supabase
 * project. Where the pieces are, what the Backend page and the connected AI see, and the requests behind them.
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

/** What Supabase calls "no charge until you go live": said before connecting and before publishing. */
export const SUPABASE_PRICING_URL = 'https://supabase.com/pricing';

// ---------------------------------------------------------------------------------------------------------------
// The Backend page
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
  projectId: string;
  returnTo: BackendReturnTo;
  /** `cancelled`: the owner said no on Supabase's page; nothing changed. */
  outcome: 'connected' | 'cancelled';
}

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

/** The error `code`s the Backend page turns into the one thing to do. */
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
