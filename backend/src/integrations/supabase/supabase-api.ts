import { SUPABASE_REF_RE } from '@repo/shared/backend';
import { z } from 'zod';

/** EXTERNAL-BACKEND-PLAN EB2.2: the only host this module talks to. */
export const SUPABASE_API = 'https://api.supabase.com';

const TIMEOUT_MS = 20_000;
/** Running SQL and deploying a function take longer than a read. */
const LONG_TIMEOUT_MS = 90_000;
/** Supabase allows 120 requests a minute per person and project: a refused one waits this long at most. */
const MAX_LIMIT_WAIT_MS = 8_000;
const MAX_LIMIT_TRIES = 3;
const MAX_ERROR_TEXT = 1_000;
/** No answer of theirs is read past this. */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * `revoked`: our tokens don't work any more. `denied`: the owner's Supabase role may not do this. `gone`: no such
 * project (or no longer ours to see). `limit`: too many requests. `busy`: Supabase isn't answering. `refused`:
 * Supabase understood and said no (a bad SQL statement, a plan limit); its words are in `message`. `uncertain`: a
 * write was sent and no answer came, so it may have happened.
 */
export type SupabaseErrorKind =
  'revoked' | 'denied' | 'scopes' | 'gone' | 'limit' | 'busy' | 'refused' | 'uncertain';

export class SupabaseApiError extends Error {
  constructor(
    readonly kind: SupabaseErrorKind,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'SupabaseApiError';
  }
}

export function supabaseErrorKind(error: unknown): SupabaseErrorKind | null {
  return error instanceof SupabaseApiError ? error.kind : null;
}

/** An error for a log line: its kind and status, never Supabase's words (they can quote an owner's data). */
export function describeSupabaseError(error: unknown): string {
  if (error instanceof SupabaseApiError) {
    return `kind=${error.kind} status=${error.status ?? '-'}`;
  }
  return `kind=unknown name=${error instanceof Error ? error.name : typeof error}`;
}

const OrganizationSchema = z.object({ slug: z.string(), name: z.string() });
export type SupabaseOrganization = z.infer<typeof OrganizationSchema>;

const ProjectSchema = z.object({
  ref: z.string().regex(SUPABASE_REF_RE),
  name: z.string(),
  region: z.string(),
  status: z.string(),
  organization_slug: z.string().optional(),
});
export type SupabaseProject = z.infer<typeof ProjectSchema>;

const RegionSchema = z.object({
  name: z.string(),
  code: z.string(),
  status: z.string().optional(),
});
const RegionsSchema = z.object({
  recommendations: z
    .object({ smartGroup: RegionSchema.optional(), specific: z.array(RegionSchema).optional() })
    .optional(),
  all: z.object({
    smartGroup: z.array(RegionSchema).default([]),
    specific: z.array(RegionSchema).default([]),
  }),
});
export type SupabaseRegions = z.infer<typeof RegionsSchema>;

const ApiKeySchema = z.object({
  api_key: z.string().nullish(),
  type: z.string().nullish(),
  name: z.string(),
});
export type SupabaseApiKey = z.infer<typeof ApiKeySchema>;

const HealthSchema = z.array(z.object({ name: z.string(), healthy: z.boolean() }));

const SecretSchema = z.object({ name: z.string(), updated_at: z.string().optional() });

const FunctionSchema = z.object({
  /** What its log lines call it. */
  id: z.string().optional(),
  slug: z.string(),
  name: z.string(),
  status: z.string(),
  version: z.number(),
  updated_at: z.number().optional(),
  verify_jwt: z.boolean().optional(),
});
export type SupabaseFunction = z.infer<typeof FunctionSchema>;

const LintSchema = z.object({
  name: z.string(),
  title: z.string().default(''),
  level: z.string(),
  description: z.string().default(''),
  detail: z.string().default(''),
  remediation: z.string().optional(),
});
export type SupabaseLint = z.infer<typeof LintSchema>;

const TokensSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive(),
  /** What our app may do, space separated ("projects:read database:write"): set on the app, never by the owner. */
  scope: z.string().optional(),
});

/** The permissions our calls need, as the self-hosting guide lists them. */
const REQUIRED_SCOPES = [
  'organizations:read',
  'analytics:read',
  ...['projects', 'database', 'auth', 'edge_functions', 'secrets'].flatMap((name) => [
    `${name}:read`,
    `${name}:write`,
  ]),
];

/**
 * The permissions our app lacks (EB1.1; production's lacked Projects on 2026-12-23). An answer without the words we know
 * counts as fine: the calls themselves still say so.
 */
export function missingScopes(scope: string | undefined): string[] {
  const granted = new Set(scope?.split(/[\s,]+/));
  if (!REQUIRED_SCOPES.some((name) => granted.has(name))) return [];
  return REQUIRED_SCOPES.filter((name) => !granted.has(name));
}

/** Supabase's own words for a call our app has no permission for; it's never about the owner's role. */
const MISSING_SCOPES_RE = /missing required scopes?\s*(?:\(([^)]*)\))?/i;

/** An approval's tokens, as they're sealed and stored. */
export interface SupabaseTokens {
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string | null;
}

export interface SupabaseAppSettings {
  clientId: string;
  clientSecret: string;
}

interface CallOptions {
  body?: unknown;
  form?: FormData;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** It changes something: a lost answer is `uncertain`, and it's never sent twice by us. */
  write?: boolean;
  long?: boolean;
}

function projectPath(ref: string, path = ''): string {
  if (!SUPABASE_REF_RE.test(ref)) throw new SupabaseApiError('gone', 'Not a Supabase project id.');
  return `/v1/projects/${ref}${path}`;
}

/** Supabase's words for an error, whichever shape it used. */
function messageOf(text: string): string {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    for (const key of ['message', 'error_description', 'msg', 'error']) {
      const value = parsed[key];
      if (typeof value === 'string' && value) return value.slice(0, MAX_ERROR_TEXT);
    }
  } catch {
    // Not JSON: the text itself, below.
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_TEXT);
}

async function readBody(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    throw new SupabaseApiError('refused', 'The answer from Supabase was too large.');
  }
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new SupabaseApiError('refused', 'The answer from Supabase was too large.');
  }
  return text;
}

/** How long a refused request waits: `retry-after` or `x-ratelimit-reset`, in seconds. */
function limitWaitMs(headers: Headers, attempt: number): number {
  const seconds = Number(headers.get('retry-after') ?? headers.get('x-ratelimit-reset'));
  return Number.isFinite(seconds) && seconds > 0 && seconds < 3_600
    ? seconds * 1_000
    : 1_000 * 2 ** attempt;
}

/**
 * EB2.2: Supabase's Management API as one owner. Every answer is checked against a schema, so a change on their side is
 * an error here and not a wrong value stored. Fetch is a parameter for tests only.
 */
export class SupabaseApi {
  constructor(
    private readonly token: (refresh: boolean) => Promise<string>,
    private readonly wait: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
  ) {}

  // --- Account ----------------------------------------------------------------------------------------------------

  organizations(): Promise<SupabaseOrganization[]> {
    return this.call('GET', '/v1/organizations', z.array(OrganizationSchema));
  }

  /** The organization's plan (`free`, `pro`…); null when Supabase doesn't say. */
  async plan(slug: string): Promise<string | null> {
    const answer = await this.call(
      'GET',
      `/v1/organizations/${encodeURIComponent(slug)}`,
      z.object({ plan: z.string().nullish() }),
    );
    return answer.plan ?? null;
  }

  regions(organizationSlug: string): Promise<SupabaseRegions> {
    return this.call('GET', '/v1/projects/available-regions', RegionsSchema, {
      query: { organization_slug: organizationSlug },
    });
  }

  // --- Projects ---------------------------------------------------------------------------------------------------

  projects(): Promise<SupabaseProject[]> {
    return this.call('GET', '/v1/projects', z.array(ProjectSchema));
  }

  project(ref: string): Promise<SupabaseProject> {
    return this.call('GET', projectPath(ref), ProjectSchema);
  }

  createProject(input: {
    organizationSlug: string;
    name: string;
    region: { type: 'specific' | 'smartGroup'; code: string };
    databasePassword: string;
    siteUrl: string;
  }): Promise<SupabaseProject> {
    return this.call('POST', '/v1/projects', ProjectSchema, {
      write: true,
      long: true,
      body: {
        organization_slug: input.organizationSlug,
        name: input.name,
        region_selection: input.region,
        db_pass: input.databasePassword,
        auth_site_url: input.siteUrl,
        // New tables are closed to the browser until a change grants access (the gate asks for exact grants).
        data_api_revoke_default_privileges: true,
      },
    });
  }

  async healthy(ref: string): Promise<boolean> {
    const services = await this.call('GET', projectPath(ref, '/health'), HealthSchema, {
      query: { services: 'auth,db,rest,storage' },
    });
    return services.length > 0 && services.every((service) => service.healthy);
  }

  async restore(ref: string): Promise<void> {
    await this.call('POST', projectPath(ref, '/restore'), null, { write: true });
  }

  apiKeys(ref: string): Promise<SupabaseApiKey[]> {
    return this.call('GET', projectPath(ref, '/api-keys'), z.array(ApiKeySchema));
  }

  createPublishableKey(ref: string, name: string): Promise<SupabaseApiKey> {
    return this.call('POST', projectPath(ref, '/api-keys'), ApiKeySchema, {
      write: true,
      body: { type: 'publishable', name },
    });
  }

  // --- Database ---------------------------------------------------------------------------------------------------

  /**
   * Runs one change, all of it or nothing, and records it in Supabase's own migration history. The key names its
   * history entry (the same key again replaces it); it doesn't stop the SQL running again, so never send it twice.
   */
  async migrate(
    ref: string,
    input: { query: string; name: string; rollback?: string; idempotencyKey: string },
  ): Promise<void> {
    await this.call('POST', projectPath(ref, '/database/migrations'), null, {
      write: true,
      long: true,
      headers: { 'Idempotency-Key': input.idempotencyKey },
      body: {
        query: input.query,
        name: input.name,
        ...(input.rollback ? { rollback: input.rollback } : {}),
      },
    });
  }

  migrations(ref: string): Promise<{ version: string; name?: string | null }[]> {
    return this.call(
      'GET',
      projectPath(ref, '/database/migrations'),
      z.array(z.object({ version: z.string(), name: z.string().nullish() })),
    );
  }

  /** Read only, by Supabase's own read-only role. */
  read(ref: string, query: string): Promise<Record<string, unknown>[]> {
    return this.call(
      'POST',
      projectPath(ref, '/database/query/read-only'),
      z.array(z.record(z.string(), z.unknown())),
      { body: { query }, long: true },
    );
  }

  /**
   * Our own statements that aren't the project's history: a key kept in the Vault, a timer. Values go beside the
   * statement, so none ends up in a log of statements. Never SQL an AI wrote.
   */
  platformQuery(
    ref: string,
    query: string,
    parameters: unknown[] = [],
  ): Promise<Record<string, unknown>[]> {
    const rows = z.array(z.record(z.string(), z.unknown()));
    return this.call('POST', projectPath(ref, '/database/query'), rows, {
      write: true,
      long: true,
      body: { query, parameters },
    });
  }

  async types(ref: string): Promise<string> {
    const answer = await this.call(
      'GET',
      projectPath(ref, '/types/typescript'),
      z.object({ types: z.string() }),
      { query: { included_schemas: 'public' }, long: true },
    );
    return answer.types;
  }

  // --- Functions and secrets ----------------------------------------------------------------------------------------

  functions(ref: string): Promise<SupabaseFunction[]> {
    return this.call('GET', projectPath(ref, '/functions'), z.array(FunctionSchema));
  }

  deployFunction(
    ref: string,
    input: {
      slug: string;
      entrypoint: string;
      verifyJwt: boolean;
      files: { path: string; content: string }[];
    },
  ): Promise<SupabaseFunction> {
    const form = new FormData();
    form.set(
      'metadata',
      JSON.stringify({
        entrypoint_path: input.entrypoint,
        name: input.slug,
        verify_jwt: input.verifyJwt,
      }),
    );
    for (const file of input.files) {
      form.append('file', new Blob([file.content], { type: 'application/typescript' }), file.path);
    }
    return this.call('POST', projectPath(ref, '/functions/deploy'), FunctionSchema, {
      write: true,
      long: true,
      form,
      query: { slug: input.slug },
    });
  }

  async deleteFunction(ref: string, slug: string): Promise<void> {
    await this.call('DELETE', projectPath(ref, `/functions/${encodeURIComponent(slug)}`), null, {
      write: true,
    });
  }

  /** Names only: the values never come back. */
  async secretNames(ref: string): Promise<string[]> {
    const rows = await this.call('GET', projectPath(ref, '/secrets'), z.array(SecretSchema));
    return rows.map((row) => row.name);
  }

  async setSecrets(ref: string, secrets: { name: string; value: string }[]): Promise<void> {
    await this.call('POST', projectPath(ref, '/secrets'), null, { write: true, body: secrets });
  }

  async deleteSecrets(ref: string, names: string[]): Promise<void> {
    await this.call('DELETE', projectPath(ref, '/secrets'), null, { write: true, body: names });
  }

  // --- Sign-in, checks and logs --------------------------------------------------------------------------------------

  authConfig(ref: string): Promise<Record<string, unknown>> {
    return this.call('GET', projectPath(ref, '/config/auth'), z.record(z.string(), z.unknown()));
  }

  async updateAuthConfig(ref: string, patch: Record<string, unknown>): Promise<void> {
    await this.call('PATCH', projectPath(ref, '/config/auth'), null, { write: true, body: patch });
  }

  async securityAdvisor(ref: string): Promise<SupabaseLint[]> {
    const answer = await this.call(
      'GET',
      projectPath(ref, '/advisors/security'),
      z.object({ lints: z.array(LintSchema) }),
      { long: true },
    );
    return answer.lints;
  }

  async logs(
    ref: string,
    input: { sql: string; from: Date; to: Date },
  ): Promise<Record<string, unknown>[]> {
    const answer = await this.call(
      'GET',
      projectPath(ref, '/analytics/endpoints/logs'),
      z.object({
        result: z.array(z.record(z.string(), z.unknown())).nullish(),
        error: z.unknown().optional(),
      }),
      {
        long: true,
        query: {
          sql: input.sql,
          iso_timestamp_start: input.from.toISOString(),
          iso_timestamp_end: input.to.toISOString(),
        },
      },
    );
    if (answer.error) {
      throw new SupabaseApiError('refused', 'Supabase couldn’t read its logs.');
    }
    return answer.result ?? [];
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async call(
    method: string,
    path: string,
    schema: null,
    options?: CallOptions,
  ): Promise<undefined>;
  private async call<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    options?: CallOptions,
  ): Promise<T>;
  private async call<T>(
    method: string,
    path: string,
    schema: z.ZodType<T> | null,
    options: CallOptions = {},
  ): Promise<T | undefined> {
    let refreshed = false;
    for (let attempt = 0; ; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop -- one try at a time
      const token = await this.token(refreshed);
      let response: Response;
      let text: string;
      try {
        // eslint-disable-next-line no-await-in-loop -- one try at a time
        response = await this.send(method, path, token, options);
        // eslint-disable-next-line no-await-in-loop -- one try at a time
        text = await readBody(response);
      } catch (error) {
        if (error instanceof SupabaseApiError) throw error;
        throw new SupabaseApiError(
          options.write ? 'uncertain' : 'busy',
          "Supabase didn't answer in time.",
        );
      }
      if (response.ok) return schema ? parseAnswer(schema, text) : undefined;
      if (response.status === 401 && !refreshed) {
        refreshed = true;
        continue;
      }
      if (response.status === 401) {
        // eslint-disable-next-line no-await-in-loop -- once, after the last try
        throw await this.refusedWith(token, text);
      }
      if (response.status === 429 && attempt < MAX_LIMIT_TRIES) {
        const ms = limitWaitMs(response.headers, attempt);
        if (ms <= MAX_LIMIT_WAIT_MS) {
          // eslint-disable-next-line no-await-in-loop -- waits for the limit, as Supabase asks
          await this.wait(ms);
          continue;
        }
      }
      throw errorFor(response.status, text, Boolean(options.write));
    }
  }

  /**
   * A fresh token refused again. Supabase also answers 401 for some settings it won't take ("Custom SMTP required to
   * configure … RATE_LIMIT_EMAIL_SENT", EB1.4, 2026-12-22), so the approval has ended only if a plain read is refused
   * too. Otherwise it's that request Supabase said no to, in its own words.
   */
  private async refusedWith(token: string, text: string): Promise<SupabaseApiError> {
    let probe: Response;
    try {
      probe = await this.send('GET', '/v1/organizations', token, {});
      await readBody(probe);
    } catch {
      return new SupabaseApiError('busy', 'Supabase isn’t answering.');
    }
    if (probe.ok) {
      return new SupabaseApiError('refused', messageOf(text) || 'Supabase refused this.', 401);
    }
    return errorFor(probe.status, '', false);
  }

  private send(
    method: string,
    path: string,
    token: string,
    options: CallOptions,
  ): Promise<Response> {
    const url = new URL(path, SUPABASE_API);
    if (url.origin !== SUPABASE_API) {
      throw new SupabaseApiError('refused', 'Not a Supabase address.');
    }
    for (const [key, value] of Object.entries(options.query ?? {}))
      url.searchParams.set(key, value);
    return fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(options.long ? LONG_TIMEOUT_MS : TIMEOUT_MS),
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...options.headers,
      },
      body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
  }
}

function parseAnswer<T>(schema: z.ZodType<T>, text: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SupabaseApiError('refused', 'Supabase answered with something we can’t read.');
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new SupabaseApiError('refused', 'Supabase answered with something we can’t read.');
  }
  return parsed.data;
}

function errorFor(status: number, text: string, write: boolean): SupabaseApiError {
  const message = messageOf(text);
  if (status === 401) {
    return new SupabaseApiError('revoked', 'The approval on Supabase ended.', status);
  }
  if (status === 403) {
    const scopes = MISSING_SCOPES_RE.exec(message);
    if (scopes) return new SupabaseApiError('scopes', scopes[1] ?? '', status);
    return new SupabaseApiError('denied', message || 'Supabase doesn’t allow this.', status);
  }
  if (status === 404 || status === 410) {
    return new SupabaseApiError('gone', message || 'Supabase doesn’t have this.', status);
  }
  if (status === 429) {
    return new SupabaseApiError('limit', 'Supabase asked us to slow down.', status);
  }
  if (status >= 500) {
    return new SupabaseApiError(
      write && status !== 503 ? 'uncertain' : 'busy',
      message || 'Supabase isn’t answering.',
      status,
    );
  }
  return new SupabaseApiError('refused', message || 'Supabase refused this.', status);
}

// ---------------------------------------------------------------------------------------------------------------
// The owner's approval (OAuth 2.0 with PKCE)
// ---------------------------------------------------------------------------------------------------------------

export function authorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
  organizationSlug?: string;
}): string {
  const url = new URL('/v1/oauth/authorize', SUPABASE_API);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (input.organizationSlug) url.searchParams.set('organization_slug', input.organizationSlug);
  return url.toString();
}

async function tokenRequest(
  app: SupabaseAppSettings,
  form: Record<string, string>,
): Promise<SupabaseTokens> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(new URL('/v1/oauth/token', SUPABASE_API), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams(form),
    });
    text = await readBody(response);
  } catch {
    throw new SupabaseApiError('busy', "Supabase didn't answer in time.");
  }
  if (!response.ok) {
    // A refused code or refresh token is a 400 or 401; anything else says nothing about the approval.
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new SupabaseApiError('revoked', messageOf(text), response.status);
    }
    throw new SupabaseApiError('busy', 'Supabase isn’t answering.', response.status);
  }
  const tokens = parseAnswer(TokensSchema, text);
  if (form.grant_type === 'authorization_code') {
    const missing = missingScopes(tokens.scope);
    if (missing.length > 0) throw new SupabaseApiError('scopes', missing.join(', '));
  }
  return {
    accessToken: tokens.access_token,
    accessExpiresAt: new Date(Date.now() + tokens.expires_in * 1_000).toISOString(),
    refreshToken: tokens.refresh_token ?? null,
  };
}

export function exchangeCode(
  app: SupabaseAppSettings,
  input: { code: string; verifier: string; redirectUri: string },
): Promise<SupabaseTokens> {
  return tokenRequest(app, {
    grant_type: 'authorization_code',
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectUri,
  });
}

export async function refreshTokens(
  app: SupabaseAppSettings,
  refreshToken: string,
): Promise<SupabaseTokens> {
  const tokens = await tokenRequest(app, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  return { ...tokens, refreshToken: tokens.refreshToken ?? refreshToken };
}

/** Gives the approval back (best effort: it also ends when the owner removes our app on Supabase). */
export async function revokeTokens(app: SupabaseAppSettings, refreshToken: string): Promise<void> {
  const response = await fetch(new URL('/v1/oauth/revoke', SUPABASE_API), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      refresh_token: refreshToken,
    }),
  });
  if (!response.ok) {
    throw new SupabaseApiError('refused', 'Supabase didn’t end the approval.', response.status);
  }
}
