import { createHash, randomBytes } from 'node:crypto';
import { SUPABASE_API } from './supabase-api';

export interface FakeSupabaseProject {
  ref: string;
  name: string;
  region: string;
  status: string;
  organization_slug: string;
  keys: { type: string; name: string; api_key: string }[];
  healthy: boolean;
  functions: {
    slug: string;
    version: number;
    verify_jwt: boolean;
    files: Record<string, string>;
  }[];
  secrets: Record<string, string>;
  auth: Record<string, unknown>;
  /** What its logs answer with, whatever is asked. */
  logs: Record<string, unknown>[];
  /** What its security advisor says. */
  lints: Record<string, unknown>[];
}

interface Grant {
  organization: string;
  access: string;
  refresh: string;
}

export interface FakeCall {
  method: string;
  path: string;
  body: unknown;
  headers: Headers;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/**
 * EXTERNAL-BACKEND-PLAN EB2.2: Supabase's Management API in memory, at the HTTP layer, so the real request building,
 * token handling and error mapping run. Strict on purpose: an unknown route, a missing token, a reused refresh token or
 * a wrong PKCE verifier fails like the real one. Shapes from Supabase's OpenAPI document, 2026-12-21.
 */
export class FakeSupabase {
  readonly clientId = '7673bde9-be72-4d75-bd5e-b0dba2c49b38';
  readonly clientSecret = 'sba_test_client_secret';
  organizations: { id: string; slug: string; name: string; plan: string }[] = [
    { id: 'o1', slug: 'pool-pros', name: 'Pool Pros', plan: 'free' },
  ];
  projects = new Map<string, FakeSupabaseProject>();
  calls: FakeCall[] = [];
  tokenTtl = 3_600;
  /** Our app's permissions, as its settings on Supabase have them. */
  scope =
    'analytics:read auth:read auth:write database:read database:write edge_functions:read edge_functions:write organizations:read projects:read projects:write secrets:read secrets:write';
  /** Answers these next, before anything else (429s, outages). */
  next: Response[] = [];
  /** Every request fails like an outage. */
  down = false;
  /** Runs before a route answers (a slow answer, a check mid-flight). */
  before: ((call: FakeCall) => Promise<void> | void) | null = null;
  /** More routes, added by a test or a later part of the plan. */
  extra: ((call: FakeCall, url: URL) => Response | null | Promise<Response | null>)[] = [];
  private codes = new Map<string, { challenge: string; redirectUri: string; slug: string }>();
  private grants: Grant[] = [];
  private counter = 0;

  addProject(input: Partial<FakeSupabaseProject> & { name: string }): FakeSupabaseProject {
    const project: FakeSupabaseProject = {
      ref: FakeSupabase.ref(),
      region: 'eu-central-1',
      status: 'ACTIVE_HEALTHY',
      organization_slug: this.organizations[0]!.slug,
      keys: [{ type: 'publishable', name: 'default', api_key: `sb_publishable_${hex(12)}` }],
      healthy: true,
      functions: [],
      secrets: {},
      logs: [],
      lints: [],
      auth: { site_url: 'http://localhost:3000', uri_allow_list: '', disable_signup: false },
      ...input,
    };
    this.projects.set(project.ref, project);
    return project;
  }

  static ref(): string {
    return [...randomBytes(20)].map((byte) => String.fromCharCode(97 + (byte % 26))).join('');
  }

  /** The owner opens the approval page and says yes: the code their browser comes back with. */
  approve(
    authorizeUrl: string,
    slug = this.organizations[0]!.slug,
  ): { code: string; state: string } {
    const url = new URL(authorizeUrl);
    if (url.origin !== SUPABASE_API || url.pathname !== '/v1/oauth/authorize') {
      throw new Error(`Not the approval page: ${authorizeUrl}`);
    }
    const query = url.searchParams;
    if (query.get('client_id') !== this.clientId) throw new Error('Unknown client');
    if (query.get('code_challenge_method') !== 'S256') throw new Error('PKCE is required');
    const code = `code_${hex(8)}`;
    this.codes.set(code, {
      challenge: query.get('code_challenge')!,
      redirectUri: query.get('redirect_uri')!,
      slug,
    });
    return { code, state: query.get('state')! };
  }

  /** The owner removed our app on Supabase. */
  revokeAll(): void {
    this.grants = [];
  }

  /** Access tokens stop working; refresh tokens still do. */
  expireAccess(): void {
    for (const grant of this.grants) grant.access = 'expired';
  }

  get liveGrants(): number {
    return this.grants.length;
  }

  count(method: string, path: string | RegExp): number {
    return this.calls.filter(
      (call) =>
        call.method === method &&
        (typeof path === 'string' ? call.path === path : path.test(call.path)),
    ).length;
  }

  /** Stands in for the global `fetch`; anything but Supabase's own API is refused. */
  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== SUPABASE_API) throw new Error(`Unexpected request to ${url.origin}`);
    const headers = new Headers(init.headers);
    const call: FakeCall = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      body:
        init.body instanceof FormData || init.body instanceof URLSearchParams
          ? init.body
          : typeof init.body === 'string'
            ? (JSON.parse(init.body) as unknown)
            : undefined,
      headers,
    };
    this.calls.push(call);
    await this.before?.(call);
    if (this.down) throw new TypeError('fetch failed');
    const queued = this.next.shift();
    if (queued) return queued;
    if (call.path === '/v1/oauth/token') return this.token(call);
    if (call.path === '/v1/oauth/revoke') {
      const { refresh_token: refresh } = call.body as { refresh_token: string };
      this.grants = this.grants.filter((grant) => grant.refresh !== refresh);
      return json(204, undefined);
    }
    const bearer = /^Bearer (.+)$/.exec(headers.get('authorization') ?? '')?.[1];
    const grant = this.grants.find((row) => row.access === bearer);
    if (!grant) return json(401, { message: 'Unauthorized' });
    for (const route of this.extra) {
      // eslint-disable-next-line no-await-in-loop -- in order
      const answer = await route(call, url);
      if (answer) return answer;
    }
    return this.route(call, url, grant);
  };

  private token(call: FakeCall): Response {
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    if (call.headers.get('authorization') !== `Basic ${basic}`) {
      return json(401, { message: 'Invalid client' });
    }
    const form = call.body as URLSearchParams;
    if (form.get('grant_type') === 'refresh_token') {
      const grant = this.grants.find((row) => row.refresh === form.get('refresh_token'));
      // Used once: the old one stops working the moment it's swapped.
      if (!grant) return json(400, { message: 'Invalid refresh token' });
      Object.assign(grant, this.tokens());
      return this.tokenAnswer(grant);
    }
    const code = this.codes.get(form.get('code') ?? '');
    this.codes.delete(form.get('code') ?? '');
    const challenge = createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url');
    if (!code || code.challenge !== challenge || code.redirectUri !== form.get('redirect_uri')) {
      return json(400, { message: 'Invalid code' });
    }
    const grant = { organization: code.slug, ...this.tokens() };
    this.grants.push(grant);
    return this.tokenAnswer(grant);
  }

  private tokens() {
    this.counter += 1;
    return { access: `sbp_oauth_${this.counter}`, refresh: `refresh_${this.counter}` };
  }

  private tokenAnswer(grant: Grant): Response {
    return json(200, {
      access_token: grant.access,
      refresh_token: grant.refresh,
      expires_in: this.tokenTtl,
      token_type: 'Bearer',
      project_refs: null,
      scope: this.scope,
    });
  }

  private async route(call: FakeCall, url: URL, grant: Grant): Promise<Response> {
    const organizations = this.organizations.filter((row) => row.slug === grant.organization);
    const visible = [...this.projects.values()].filter(
      (row) => row.organization_slug === grant.organization,
    );
    const key = `${call.method} ${call.path}`;
    if (key === 'GET /v1/organizations') {
      return json(
        200,
        organizations.map(({ id, slug, name }) => ({ id, slug, name })),
      );
    }
    if (call.method === 'GET' && call.path.startsWith('/v1/organizations/')) {
      const found = organizations.find((row) => call.path.endsWith(`/${row.slug}`));
      return found ? json(200, found) : json(404, { message: 'Not found' });
    }
    if (key === 'GET /v1/projects/available-regions') {
      if (!url.searchParams.get('organization_slug')) return json(400, { message: 'Missing slug' });
      const frankfurt = { name: 'Central EU (Frankfurt)', code: 'eu-central-1', type: 'specific' };
      const emea = { name: 'Europe', code: 'emea', type: 'smartGroup' };
      return json(200, {
        recommendations: { smartGroup: emea, specific: [frankfurt] },
        all: {
          smartGroup: [{ name: 'Americas', code: 'americas', type: 'smartGroup' }, emea],
          specific: [
            frankfurt,
            { name: 'Full', code: 'us-east-1', type: 'specific', status: 'capacity' },
          ],
        },
      });
    }
    if (key === 'GET /v1/projects') return json(200, visible.map(publicProject));
    if (key === 'POST /v1/projects') return this.create(call.body as Record<string, unknown>);
    const match = /^\/v1\/projects\/([a-z]{20})(\/.*)?$/.exec(call.path);
    const project = match && visible.find((row) => row.ref === match[1]);
    if (!match || !project) return json(404, { message: 'Project not found' });
    const removed = call.method === 'DELETE' ? /^\/functions\/([^/]+)$/.exec(match[2] ?? '') : null;
    if (removed) {
      const at = project.functions.findIndex((row) => row.slug === removed[1]);
      if (at === -1) return json(404, { message: 'Function not found' });
      project.functions.splice(at, 1);
      return json(200, undefined);
    }
    switch (`${call.method} ${match[2] ?? ''}`) {
      case 'GET ':
        return json(200, publicProject(project));
      case 'GET /health':
        return json(
          200,
          (url.searchParams.get('services') ?? '').split(',').map((name) => ({
            name,
            healthy: project.healthy,
            status: project.healthy ? 'ACTIVE_HEALTHY' : 'COMING_UP',
          })),
        );
      case 'GET /api-keys':
        return json(200, project.keys);
      case 'POST /api-keys': {
        const { type, name } = call.body as { type: string; name: string };
        const made = { type, name, api_key: `sb_${type}_${hex(12)}` };
        project.keys.push(made);
        return json(201, made);
      }
      case 'POST /restore':
        project.status = 'COMING_UP';
        return json(200, undefined);
      case 'GET /functions':
        return json(200, project.functions.map(publicFunction));
      case 'POST /functions/deploy':
        return json(201, await deployFunction(project, call.body as FormData, url));
      case 'GET /secrets':
        // The real one answers with digests, never values.
        return json(
          200,
          Object.keys(project.secrets).map((name) => ({ name, value: 'digest' })),
        );
      case 'POST /secrets':
        for (const { name, value } of call.body as { name: string; value: string }[]) {
          if (name.startsWith('SUPABASE_')) return json(400, { message: 'Reserved prefix' });
          project.secrets[name] = value;
        }
        return json(201, undefined);
      case 'DELETE /secrets':
        for (const name of call.body as string[]) delete project.secrets[name];
        return json(200, undefined);
      case 'GET /analytics/endpoints/logs': {
        const from = Date.parse(url.searchParams.get('iso_timestamp_start') ?? '');
        const to = Date.parse(url.searchParams.get('iso_timestamp_end') ?? '');
        if (!(to - from <= 86_400_000)) return json(400, { message: 'At most 24 hours' });
        call.body = url.searchParams.get('sql');
        return json(200, { result: project.logs, error: null });
      }
      case 'GET /advisors/security':
        return json(200, { lints: project.lints });
      case 'GET /config/auth':
        return json(200, project.auth);
      case 'PATCH /config/auth':
        Object.assign(project.auth, call.body);
        return json(200, project.auth);
      default:
        return json(404, { message: `No fake route for ${call.method} ${call.path}` });
    }
  }

  private create(body: Record<string, unknown>): Response {
    const slug = String(body.organization_slug);
    const free = this.organizations.find((row) => row.slug === slug)?.plan === 'free';
    const active = [...this.projects.values()].filter(
      (row) => row.organization_slug === slug && row.status !== 'INACTIVE',
    );
    if (free && active.length >= 2) {
      return json(400, {
        message:
          'The following organization members have reached their maximum limits for the number of active free projects within organizations where they are an administrator or owner: ana (2 project limit).',
      });
    }
    if (String(body.db_pass).length < 16) return json(400, { message: 'Password is too weak' });
    const region = body.region_selection as { type: string; code: string };
    const project = this.addProject({
      name: String(body.name),
      region: region.type === 'smartGroup' ? 'eu-west-1' : region.code,
      organization_slug: slug,
      status: 'COMING_UP',
      healthy: false,
    });
    return json(201, publicProject(project));
  }
}

async function deployFunction(project: FakeSupabaseProject, form: FormData, url: URL) {
  const slug = url.searchParams.get('slug')!;
  const metadata = JSON.parse(form.get('metadata') as string) as {
    entrypoint_path: string;
    verify_jwt: boolean;
  };
  const files: Record<string, string> = {};
  for (const file of form.getAll('file')) {
    // eslint-disable-next-line no-await-in-loop -- a few small files
    if (file instanceof File) files[file.name] = await file.text();
  }
  if (!files[metadata.entrypoint_path]) throw new Error('The entrypoint was not sent.');
  const known = project.functions.find((row) => row.slug === slug);
  const row = {
    slug,
    version: (known?.version ?? 0) + 1,
    verify_jwt: metadata.verify_jwt,
    files,
  };
  project.functions = [...project.functions.filter((entry) => entry.slug !== slug), row];
  return publicFunction(row);
}

function publicFunction({ slug, version, verify_jwt }: FakeSupabaseProject['functions'][number]) {
  return {
    id: `id-${slug}`,
    slug,
    name: slug,
    status: 'ACTIVE',
    version,
    verify_jwt,
    updated_at: 0,
  };
}

function hex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

function publicProject(project: FakeSupabaseProject) {
  return {
    id: project.ref,
    ref: project.ref,
    name: project.name,
    region: project.region,
    status: project.status,
    organization_slug: project.organization_slug,
    created_at: '2026-12-21T00:00:00Z',
  };
}
