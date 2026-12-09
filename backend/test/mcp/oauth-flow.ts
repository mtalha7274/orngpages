import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { UserEntity } from '../../src/database/entities';
import { authedAgent } from '../factories';

export const REDIRECT = 'http://localhost:43123/callback';

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** MCP-SERVER-PLAN tests: an app registering itself (DCR), as Cursor or VS Code does. */
export async function registerClient(app: INestApplication, redirect = REDIRECT): Promise<string> {
  const response = await request(app.getHttpServer())
    .post('/api/v1/oauth/register')
    .send({
      client_name: 'Test Client',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
    });
  if (response.status !== 201)
    throw new Error(`register ${response.status} ${JSON.stringify(response.body)}`);
  return (response.body as { client_id: string }).client_id;
}

/** `/authorize` up to the consent page: the pending request's id. */
export async function startAuthorize(
  app: INestApplication,
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {},
): Promise<string> {
  const response = await request(app.getHttpServer())
    .get('/api/v1/oauth/authorize')
    .query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'xyz',
      scope: 'projects:read projects:write projects:publish',
      resource: `${process.env.APP_URL!.replace(/\/$/, '')}/mcp`,
      ...extra,
    });
  if (response.status !== 302)
    throw new Error(`authorize ${response.status} ${response.text.slice(0, 200)}`);
  const location = new URL(response.headers.location!);
  const id = location.searchParams.get('request');
  if (!id) throw new Error(`authorize went to ${location.toString()}`);
  return id;
}

/** The owner's Allow on the consent page; the URL the browser is sent back to. */
export async function approve(
  app: INestApplication,
  user: Pick<UserEntity, 'id'>,
  requestId: string,
  pick: { projectIds?: string[]; allProjects?: boolean; scopes?: string[] },
): Promise<URL> {
  const agent = authedAgent(app, user);
  const view = await agent.get(`/api/v1/oauth/consent/${requestId}`);
  if (view.status !== 200) throw new Error(`consent view ${view.status}`);
  const decided = await agent
    .post(`/api/v1/oauth/consent/${requestId}`)
    .send({ nonce: (view.body as { nonce: string }).nonce, approve: true, ...pick });
  if (decided.status !== 200)
    throw new Error(`consent ${decided.status} ${JSON.stringify(decided.body)}`);
  return new URL((decided.body as { redirectTo: string }).redirectTo);
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
  expires_in: number;
}

export function tokenRequest(app: INestApplication, form: Record<string, string>) {
  return request(app.getHttpServer()).post('/api/v1/oauth/token').type('form').send(form);
}

/** The whole flow for `user`: register, authorize, Allow, exchange the code. */
export async function connect(
  app: INestApplication,
  user: Pick<UserEntity, 'id'>,
  pick: { projectIds?: string[]; allProjects?: boolean; scopes?: string[] },
): Promise<{ clientId: string; tokens: Tokens }> {
  const clientId = await registerClient(app);
  const { verifier, challenge } = pkcePair();
  // Asks for what the test means to pick (consent can only narrow what was asked).
  const base = ['projects:read', 'projects:write', 'projects:publish'];
  const more = (pick.scopes ?? []).filter((scope) => !base.includes(scope));
  const asked: Record<string, string> =
    more.length > 0 ? { scope: [...base, ...more].join(' ') } : {};
  const requestId = await startAuthorize(app, clientId, challenge, asked);
  const back = await approve(app, user, requestId, pick);
  const response = await tokenRequest(app, {
    grant_type: 'authorization_code',
    client_id: clientId,
    code: back.searchParams.get('code')!,
    redirect_uri: REDIRECT,
    code_verifier: verifier,
  });
  if (response.status !== 200)
    throw new Error(`token ${response.status} ${JSON.stringify(response.body)}`);
  return { clientId, tokens: response.body as Tokens };
}

export function mcpCall(
  app: INestApplication,
  token: string | null,
  body: unknown = { jsonrpc: '2.0', id: 1, method: 'tools/list' },
) {
  const req = request(app.getHttpServer())
    .post('/mcp')
    .set('Accept', 'application/json, text/event-stream');
  return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body as object);
}
