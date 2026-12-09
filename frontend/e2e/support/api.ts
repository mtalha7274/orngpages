import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { E2E_DATABASE, E2E_DEV_STACK } from '../../playwright.config';
import { starterSiteFiles } from './starter-site';

/** Helpers that set state up through the real API (F13.5), so each flow spec starts where it needs to. They use
 * `page.request`, which shares the browser context's cookies: a signup here is a signed-in browser too. */

export const PASSWORD = 'pool-season-2026';

/** The dev stack checks that the domain takes mail (example.com doesn't); outside production no mail is sent. */
const EMAIL_DOMAIN = process.env.E2E_EMAIL_DOMAIN ?? (E2E_DEV_STACK ? 'gmail.com' : 'example.com');

export function uniqueEmail(tag: string): string {
  return `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@${EMAIL_DOMAIN}`;
}

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** Runs SQL on the stack's database, for the few things a test can't do through the API. */
function sql(statement: string): string {
  return execFileSync(
    'docker',
    [
      'compose',
      '-f',
      'docker-compose.yml',
      '--env-file',
      '.env.dev',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'orngpages',
      '-d',
      E2E_DATABASE,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      statement,
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
}

const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** CE1.15: editing code comes with a plan. One OrngPages subscription per account (`product` defaults to OrngPages'
 * since ORNGBOT-PRICING-PLAN's migration 069, which made the key `userId, product`). Billing is on in dev, so a test owner gets a manual Starter plan, the
 * way the admin gives one. */
export function grantPlan(email: string, plan = 'starter'): void {
  const out =
    sql(`INSERT INTO subscriptions (id, "userId", status, "currentPeriodEnd", plan, source)
    SELECT gen_random_uuid(), id, 'active', now() + interval '1 month', ${quoted(plan)}, 'manual'
    FROM users WHERE email = ${quoted(email)}
    ON CONFLICT ("userId", product) DO UPDATE SET status = 'active', plan = EXCLUDED.plan, source = 'manual', "endsAt" = NULL`);
  expect(out, 'the plan is written').toContain('INSERT 0 1');
}

async function json<T>(response: Awaited<ReturnType<APIRequestContext['get']>>): Promise<T> {
  expect(response.ok(), `${response.url()} → ${response.status()} ${await response.text()}`).toBe(
    true,
  );
  return (await response.json()) as T;
}

export interface Owner {
  email: string;
  token: string;
  headers: Record<string, string>;
}

/** Signup gives no session until the email is verified (CHAT-RELIABILITY-PLAN R5), so the test marks it verified
 * (the link in the email) and logs in, which also signs the browser in. */
export async function signUp(page: Page, tag: string): Promise<Owner> {
  const email = uniqueEmail(tag);
  await json(
    await page.request.post('/api/v1/auth/signup', { data: { email, password: PASSWORD } }),
  );
  sql(`UPDATE users SET "emailVerifiedAt" = now() WHERE email = ${quoted(email)}`);
  const { accessToken } = await json<{ accessToken: string }>(
    await page.request.post('/api/v1/auth/login', { data: { email, password: PASSWORD } }),
  );
  return { email, token: accessToken, headers: { authorization: `Bearer ${accessToken}` } };
}

export const INTAKE = {
  businessName: 'Blue Lagoon Pools',
  businessType: 'pool-spa',
  targetCustomers: ['Homeowners'],
  services: ['Weekly cleaning', 'Repairs'],
  vibe: ['friendly'],
  brandColors: 'none',
  contact: { phone: '+1 555 010 2938', email: 'hello@bluelagoon.example' },
  goals: ['quotes'],
};

/** Finishes a site's intake and writes the starter site (a finished site, no AI) through the code API, the way
 * an owner's own code would be saved (O30). Saving code needs a plan (CE1.15), so the owner needs one first
 * (`ownerWithSite` gives it). */
export async function finishSite(
  page: Page,
  headers: Record<string, string>,
  projectId: string,
  intake: Record<string, unknown> = INTAKE,
): Promise<void> {
  const base = `/api/v1/projects/${projectId}`;
  await json(await page.request.patch(`${base}/intake`, { headers, data: intake }));
  await json(await page.request.post(`${base}/intake/complete`, { headers }));
  const { versionId } = await json<{ versionId: string }>(
    await page.request.get(`${base}/code`, { headers }),
  );
  const saved = await json<{ ok: boolean }>(
    await page.request.put(`${base}/code/files`, {
      headers,
      data: { baseVersionId: versionId, files: starterSiteFiles(), summary: 'Starter site' },
    }),
  );
  expect(saved.ok, 'the starter site builds').toBe(true);
}

/** A signed-up owner with a finished site (the no-AI starter site), ready for the builder. */
export async function ownerWithSite(page: Page, tag: string) {
  const owner = await signUp(page, tag);
  grantPlan(owner.email);
  const { headers } = owner;
  const project = await json<{ id: string; slug: string }>(
    await page.request.post('/api/v1/projects', { headers, data: {} }),
  );
  await finishSite(page, headers, project.id);
  return { owner, project };
}

/**
 * MCP-FIRST-PLAN MF5.5: an owner with a connected app (every project, every permission but the builder's), as if
 * they had approved it on the consent page, and the raw access token that app would hold. Only its SHA-256 is stored.
 */
export function connectApp(email: string, appName = 'E2E App'): string {
  const token = `opm_at_${randomBytes(32).toString('base64url')}`;
  const hash = createHash('sha256').update(token, 'utf8').digest('hex');
  const out = sql(`WITH u AS (
      UPDATE users SET features = array_append(array_remove(features, 'mcp'), 'mcp')
      WHERE email = ${quoted(email)} RETURNING id
    ), c AS (
      INSERT INTO mcp_clients (id, "clientId", kind, name, "redirectUris")
      VALUES (gen_random_uuid(), gen_random_uuid()::text, 'dcr', ${quoted(appName)}, '[]'::jsonb) RETURNING id
    ), g AS (
      INSERT INTO mcp_grants (id, "userId", "clientId", scopes, "allProjects")
      SELECT gen_random_uuid(), u.id, c.id, ARRAY['projects:read','projects:write','projects:publish'], true FROM u, c
      RETURNING id
    )
    INSERT INTO mcp_tokens (id, "grantId", kind, "tokenHash", "familyId", "expiresAt")
    SELECT gen_random_uuid(), g.id, 'access', decode('${hash}', 'hex'), gen_random_uuid(), now() + interval '1 hour' FROM g`);
  expect(out, 'the connection is written').toContain('INSERT 0 1');
  return token;
}

/** One MCP tool call, as a connected app makes it (JSON-RPC over HTTP; the answer may come as one SSE event). */
export async function mcpTool(
  request: APIRequestContext,
  apiUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await request.post(`${apiUrl}/mcp`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  const text = await response.text();
  expect(response.ok(), `${name} → ${response.status()} ${text}`).toBe(true);
  const body = text.startsWith('{') ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? '{}');
  const result = (
    JSON.parse(body) as {
      result?: { structuredContent?: Record<string, unknown>; isError?: boolean };
    }
  ).result;
  expect(result?.isError, `${name}: ${body}`).not.toBe(true);
  return result?.structuredContent ?? {};
}
