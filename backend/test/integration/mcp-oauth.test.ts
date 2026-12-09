import { DataSource } from 'typeorm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ENTITIES,
  McpGrantEntity,
  McpGrantProjectEntity,
  McpTokenEntity,
  UserEntity,
} from '../../src/database/entities';
import { CIMD_FETCHER, type CimdFetcher } from '../../src/mcp/oauth/oauth-clients.service';
import { authedAgent, projectFactory, userFactory } from '../factories';
import {
  approve,
  connect,
  mcpCall,
  pkcePair,
  REDIRECT,
  registerClient,
  startAuthorize,
  tokenRequest,
} from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const CIMD_URL = 'https://client.example.test/oauth/metadata.json';
const cimdDocuments = new Map<string, string>();
const cimdFetcher: CimdFetcher = (url) => {
  const body = cimdDocuments.get(url);
  return body ? Promise.resolve({ finalUrl: url, body }) : Promise.reject(new Error('unreachable'));
};

function appUrl(): string {
  return process.env.APP_URL!.replace(/\/$/, '');
}

/** MCP-SERVER-PLAN MC4: the OAuth server, end to end, and the ways it must say no. */
describe('MCP OAuth (MCP-SERVER-PLAN MC4)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    const previous = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    testApp = await createTestApp({ overrides: [[CIMD_FETCHER, cimdFetcher]] });
    if (previous === undefined) delete process.env.MCP_SERVER_ENABLED;
    else process.env.MCP_SERVER_ENABLED = previous;
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    await resetState(dataSource);
    cimdDocuments.clear();
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const app = () => testApp.app;
  const owner = (features: string[] = ['mcp']) => userFactory(dataSource)({ features });

  describe('discovery', () => {
    it('serves authorization server metadata at the issuer root', async () => {
      const response = await request(app().getHttpServer()).get(
        '/.well-known/oauth-authorization-server',
      );
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        issuer: appUrl(),
        authorization_endpoint: `${appUrl()}/api/v1/oauth/authorize`,
        token_endpoint: `${appUrl()}/api/v1/oauth/token`,
        registration_endpoint: `${appUrl()}/api/v1/oauth/register`,
        revocation_endpoint: `${appUrl()}/api/v1/oauth/revoke`,
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      });
      expect(response.body.scopes_supported).toContain('offline_access');
    });

    it('answers a bad token with invalid_token and the metadata pointer', async () => {
      const response = await mcpCall(app(), 'opm_at_not-a-real-token');
      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toContain('error="invalid_token"');
      expect(response.headers['www-authenticate']).toContain(
        `resource_metadata="${appUrl()}/.well-known/oauth-protected-resource/mcp"`,
      );
    });

    it('never takes our own session token on /mcp', async () => {
      const user = await owner();
      const session = authedAgent(app(), user);
      const response = await session
        .post('/mcp')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(response.status).toBe(401);
    });
  });

  describe('the flow', () => {
    it('pre-ticks the project the owner opened the connect card from, and only their own (MCP-FIRST-PLAN MF3.4)', async () => {
      const user = await owner();
      const stranger = await owner();
      const [mine, other] = await Promise.all([
        projectFactory(dataSource)({ userId: user.id }),
        projectFactory(dataSource)({ userId: user.id }),
      ]);
      const theirs = await projectFactory(dataSource)({ userId: stranger.id });
      const session = authedAgent(app(), user);
      const clientId = await registerClient(app());
      const view = async () => {
        const requestId = await startAuthorize(app(), clientId, pkcePair().challenge);
        return (await session.get(`/api/v1/oauth/consent/${requestId}`).expect(200)).body as {
          preselectedProjectIds: string[];
        };
      };
      // Nothing opened yet: nothing pre-ticked, as before.
      expect((await view()).preselectedProjectIds).toEqual([]);
      await session
        .post('/api/v1/mcp-connections/connecting')
        .send({ projectId: theirs.id })
        .expect(404);
      await session.post('/api/v1/mcp-connections/connecting').send({}).expect(400);
      await session
        .post('/api/v1/mcp-connections/connecting')
        .send({ projectId: mine.id })
        .expect(204);
      expect((await view()).preselectedProjectIds).toEqual([mine.id]);
      // The latest card wins.
      await session
        .post('/api/v1/mcp-connections/connecting')
        .send({ projectId: other.id })
        .expect(204);
      expect((await view()).preselectedProjectIds).toEqual([other.id]);
      // Another account sees nothing of it.
      const strangerRequest = await startAuthorize(app(), clientId, pkcePair().challenge);
      const strangerView = await authedAgent(app(), stranger)
        .get(`/api/v1/oauth/consent/${strangerRequest}`)
        .expect(200);
      expect(strangerView.body.preselectedProjectIds).toEqual([]);
    });

    it('registers, asks, lets the owner pick projects, and issues working tokens', async () => {
      const user = await owner();
      const [picked, other] = await Promise.all([
        projectFactory(dataSource)({ userId: user.id }),
        projectFactory(dataSource)({ userId: user.id }),
      ]);
      const clientId = await registerClient(app());
      const { verifier, challenge } = pkcePair();
      const requestId = await startAuthorize(app(), clientId, challenge);
      const view = await authedAgent(app(), user).get(`/api/v1/oauth/consent/${requestId}`);
      expect(view.body).toMatchObject({
        available: true,
        client: { name: 'Test Client', redirectHost: 'localhost:43123', verified: false },
      });
      expect(view.body.scopes.map((s: { id: string }) => s.id)).toEqual([
        'projects:read',
        'projects:write',
        'projects:publish',
      ]);
      expect(view.body.projects.map((p: { id: string }) => p.id).toSorted()).toEqual(
        [picked.id, other.id].toSorted(),
      );
      const back = await approve(app(), user, requestId, {
        projectIds: [picked.id],
        scopes: ['projects:read', 'projects:write'],
      });
      expect(back.origin + back.pathname).toBe(REDIRECT);
      expect(back.searchParams.get('state')).toBe('xyz');
      expect(back.searchParams.get('iss')).toBe(appUrl());
      const tokens = await tokenRequest(app(), {
        grant_type: 'authorization_code',
        client_id: clientId,
        code: back.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
        resource: `${appUrl()}/mcp`,
      });
      expect(tokens.status).toBe(200);
      expect(tokens.headers['cache-control']).toBe('no-store');
      expect(tokens.body).toMatchObject({
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'projects:read projects:write',
      });
      expect(tokens.body.access_token).toMatch(/^opm_at_/);
      expect(tokens.body.refresh_token).toMatch(/^opm_rt_/);
      expect((await mcpCall(app(), tokens.body.access_token)).status).toBe(200);
      const grant = await dataSource
        .getRepository(McpGrantEntity)
        .findOneByOrFail({ userId: user.id });
      const projects = await dataSource
        .getRepository(McpGrantProjectEntity)
        .findBy({ grantId: grant.id });
      expect(projects.map((row) => row.projectId)).toEqual([picked.id]);
      // Only hashes are stored.
      const stored = await dataSource.getRepository(McpTokenEntity).findBy({ grantId: grant.id });
      const raw = [tokens.body.access_token, tokens.body.refresh_token] as string[];
      expect(
        stored.some((row) => raw.some((token) => row.tokenHash.toString('utf8').includes(token))),
      ).toBe(false);
    });

    it('rotates refresh tokens and ends the connection when a used one comes back', async () => {
      const user = await owner();
      const { clientId, tokens } = await connect(app(), user, { allProjects: true });
      const first = await tokenRequest(app(), {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: tokens.refresh_token,
      });
      expect(first.status).toBe(200);
      expect(first.body.refresh_token).not.toBe(tokens.refresh_token);
      expect((await mcpCall(app(), first.body.access_token)).status).toBe(200);
      const replay = await tokenRequest(app(), {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: tokens.refresh_token,
      });
      expect(replay.status).toBe(400);
      expect(replay.body.error).toBe('invalid_grant');
      // The reuse revoked everything this connection had.
      expect((await mcpCall(app(), first.body.access_token)).status).toBe(401);
      const again = await tokenRequest(app(), {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: first.body.refresh_token,
      });
      expect(again.body.error).toBe('invalid_grant');
    });

    it('refuses a refresh that asks for more than was given', async () => {
      const user = await owner();
      const { clientId, tokens } = await connect(app(), user, {
        allProjects: true,
        scopes: ['projects:read'],
      });
      const response = await tokenRequest(app(), {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: tokens.refresh_token,
        scope: 'projects:read projects:write',
      });
      expect(response.body.error).toBe('invalid_scope');
    });

    it('revokes a token (RFC 7009) and the token stops working', async () => {
      const user = await owner();
      const { tokens } = await connect(app(), user, { allProjects: true });
      const revoked = await request(app().getHttpServer())
        .post('/api/v1/oauth/revoke')
        .type('form')
        .send({ token: tokens.access_token });
      expect(revoked.status).toBe(200);
      const after = await mcpCall(app(), tokens.access_token);
      expect(after.status).toBe(401);
      expect(after.headers['www-authenticate']).toContain('error="invalid_token"');
    });

    // MF-U3 (switch day): the feature is on for every account, so only a suspension can take it away.
    it('stops every token at once when the account is suspended', async () => {
      const user = await owner();
      const { tokens } = await connect(app(), user, { allProjects: true });
      expect((await mcpCall(app(), tokens.access_token)).status).toBe(200);
      await dataSource.getRepository(UserEntity).update(user.id, { suspendedAt: new Date() });
      expect((await mcpCall(app(), tokens.access_token)).status).toBe(401);
    });

    it('connects an app known by its Client ID Metadata Document', async () => {
      cimdDocuments.set(
        CIMD_URL,
        JSON.stringify({
          client_id: CIMD_URL,
          client_name: 'Metadata App',
          redirect_uris: [REDIRECT],
        }),
      );
      const user = await owner();
      const { verifier, challenge } = pkcePair();
      const requestId = await startAuthorize(app(), CIMD_URL, challenge);
      const back = await approve(app(), user, requestId, { allProjects: true });
      const tokens = await tokenRequest(app(), {
        grant_type: 'authorization_code',
        client_id: CIMD_URL,
        code: back.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      });
      expect(tokens.status).toBe(200);
    });
  });

  describe('saying no', () => {
    it('shows a page, never a redirect, for an unknown app or a return address it did not register', async () => {
      const unknown = await request(app().getHttpServer()).get('/api/v1/oauth/authorize').query({
        client_id: 'nope',
        redirect_uri: 'https://evil.example/cb',
        response_type: 'code',
      });
      expect(unknown.status).toBe(400);
      expect(unknown.headers.location).toBeUndefined();
      const clientId = await registerClient(app());
      const wrong = await request(app().getHttpServer()).get('/api/v1/oauth/authorize').query({
        client_id: clientId,
        redirect_uri: 'https://evil.example/cb',
        response_type: 'code',
      });
      expect(wrong.status).toBe(400);
      expect(wrong.headers.location).toBeUndefined();
      expect(wrong.text).not.toContain('evil.example');
    });

    it('sends a request without S256 PKCE back with an error', async () => {
      const clientId = await registerClient(app());
      for (const extra of [{ code_challenge_method: 'plain' }, { code_challenge: '' }]) {
        // oxlint-disable-next-line no-await-in-loop -- two cases, one after the other
        const response = await request(app().getHttpServer())
          .get('/api/v1/oauth/authorize')
          .query({
            client_id: clientId,
            redirect_uri: REDIRECT,
            response_type: 'code',
            code_challenge: pkcePair().challenge,
            code_challenge_method: 'S256',
            state: 's1',
            ...extra,
          });
        expect(response.status).toBe(302);
        const back = new URL(response.headers.location!);
        expect(back.searchParams.get('error')).toBe('invalid_request');
        expect(back.searchParams.get('state')).toBe('s1');
        expect(back.searchParams.get('iss')).toBe(appUrl());
      }
    });

    it('refuses a token for another resource', async () => {
      const clientId = await registerClient(app());
      const response = await request(app().getHttpServer()).get('/api/v1/oauth/authorize').query({
        client_id: clientId,
        redirect_uri: REDIRECT,
        response_type: 'code',
        code_challenge: pkcePair().challenge,
        code_challenge_method: 'S256',
        resource: 'https://other.example/mcp',
      });
      expect(new URL(response.headers.location!).searchParams.get('error')).toBe('invalid_target');
    });

    it('refuses to register confidential clients and unsafe return addresses', async () => {
      const server = app().getHttpServer();
      const secret = await request(server)
        .post('/api/v1/oauth/register')
        .send({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' });
      expect(secret.body.error).toBe('invalid_client_metadata');
      for (const uri of [
        'http://evil.example/cb',
        'javascript:alert(1)',
        'https://a.example/cb#x',
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- a few cases, in order
        const response = await request(server)
          .post('/api/v1/oauth/register')
          .send({ redirect_uris: [uri] });
        expect(response.body.error).toBe('invalid_redirect_uri');
      }
    });

    it('binds a consent request to the first owner who opens it (CSRF and replay)', async () => {
      const [alice, mallory] = await Promise.all([owner(), owner()]);
      const clientId = await registerClient(app());
      const requestId = await startAuthorize(app(), clientId, pkcePair().challenge);
      const view = await authedAgent(app(), alice).get(`/api/v1/oauth/consent/${requestId}`);
      expect(view.status).toBe(200);
      expect(
        (await authedAgent(app(), mallory).get(`/api/v1/oauth/consent/${requestId}`)).status,
      ).toBe(404);
      // Without the session's bearer token (a cross-site form), nothing happens.
      const anonymous = await request(app().getHttpServer())
        .post(`/api/v1/oauth/consent/${requestId}`)
        .send({ nonce: view.body.nonce, approve: true, allProjects: true });
      expect(anonymous.status).toBe(401);
      const wrongNonce = await authedAgent(app(), alice)
        .post(`/api/v1/oauth/consent/${requestId}`)
        .send({ nonce: 'guess', approve: true, allProjects: true });
      expect(wrongNonce.status).toBe(404);
      const ok = await authedAgent(app(), alice)
        .post(`/api/v1/oauth/consent/${requestId}`)
        .send({ nonce: view.body.nonce, approve: true, allProjects: true });
      expect(ok.status).toBe(200);
      const replay = await authedAgent(app(), alice)
        .post(`/api/v1/oauth/consent/${requestId}`)
        .send({ nonce: view.body.nonce, approve: true, allProjects: true });
      expect(replay.status).toBe(404);
    });

    it("won't grant another account's project, nothing at all, or more scopes than asked", async () => {
      const [alice, bob] = await Promise.all([owner(), owner()]);
      const bobs = await projectFactory(dataSource)({ userId: bob.id });
      const clientId = await registerClient(app());
      const decide = async (body: Record<string, unknown>) => {
        const requestId = await startAuthorize(app(), clientId, pkcePair().challenge, {
          scope: 'projects:read',
        });
        const agent = authedAgent(app(), alice);
        const view = await agent.get(`/api/v1/oauth/consent/${requestId}`);
        return agent
          .post(`/api/v1/oauth/consent/${requestId}`)
          .send({ nonce: view.body.nonce, approve: true, ...body });
      };
      expect((await decide({ projectIds: [bobs.id] })).status).toBe(404);
      expect((await decide({ projectIds: [] })).status).toBe(422);
      const narrowed = await decide({
        allProjects: true,
        scopes: ['projects:read', 'contacts:read'],
      });
      expect(narrowed.status).toBe(200);
      const grant = await dataSource
        .getRepository(McpGrantEntity)
        .findOneByOrFail({ userId: alice.id });
      expect(grant.scopes).toEqual(['projects:read']);
    });

    it('sends Deny back as access_denied', async () => {
      const user = await owner();
      const clientId = await registerClient(app());
      const requestId = await startAuthorize(app(), clientId, pkcePair().challenge);
      const agent = authedAgent(app(), user);
      const view = await agent.get(`/api/v1/oauth/consent/${requestId}`);
      const denied = await agent
        .post(`/api/v1/oauth/consent/${requestId}`)
        .send({ nonce: view.body.nonce, approve: false });
      expect(new URL(denied.body.redirectTo).searchParams.get('error')).toBe('access_denied');
      expect(await dataSource.getRepository(McpGrantEntity).count()).toBe(0);
    });

    // MF-U3 (switch day): "Connect AI tools" is on for everyone, with no feature set on the account.
    it('lets any account connect, with no feature set on it', async () => {
      const user = await owner([]);
      const clientId = await registerClient(app());
      const requestId = await startAuthorize(app(), clientId, pkcePair().challenge);
      const agent = authedAgent(app(), user);
      const view = await agent.get(`/api/v1/oauth/consent/${requestId}`);
      expect(view.body.available).toBe(true);
      const approved = await agent
        .post(`/api/v1/oauth/consent/${requestId}`)
        .send({ nonce: view.body.nonce, approve: true, allProjects: true });
      expect(approved.status).toBe(200);
    });

    it('burns a code presented with the wrong verifier, client or redirect', async () => {
      const user = await owner();
      const clientId = await registerClient(app());
      const { verifier, challenge } = pkcePair();
      const requestId = await startAuthorize(app(), clientId, challenge);
      const back = await approve(app(), user, requestId, { allProjects: true });
      const code = back.searchParams.get('code')!;
      const wrong = await tokenRequest(app(), {
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: REDIRECT,
        code_verifier: pkcePair().verifier,
      });
      expect(wrong.body.error).toBe('invalid_grant');
      const right = await tokenRequest(app(), {
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      });
      expect(right.body.error).toBe('invalid_grant');
    });
  });

  describe('Connected apps', () => {
    it('lists the connection with its projects and permissions, and Revoke ends it', async () => {
      const user = await owner();
      const project = await projectFactory(dataSource)({ userId: user.id, name: 'Pool Pros' });
      const { tokens } = await connect(app(), user, {
        projectIds: [project.id],
        scopes: ['projects:read'],
      });
      expect((await mcpCall(app(), tokens.access_token)).status).toBe(200);
      const agent = authedAgent(app(), user);
      const listed = await agent.get('/api/v1/mcp-connections');
      expect(listed.status).toBe(200);
      expect(listed.body.connections).toHaveLength(1);
      expect(listed.body.connections[0]).toMatchObject({
        appName: 'Test Client',
        allProjects: false,
        projects: [{ id: project.id, name: 'Pool Pros' }],
        scopes: [{ id: 'projects:read' }],
      });
      expect(listed.body.connections[0].lastUsedAt).not.toBeNull();
      const id = listed.body.connections[0].id as string;
      expect((await agent.delete(`/api/v1/mcp-connections/${id}`)).status).toBe(204);
      expect((await mcpCall(app(), tokens.access_token)).status).toBe(401);
      expect((await agent.get('/api/v1/mcp-connections')).body.connections).toEqual([]);
    });

    it("can't see or revoke another account's connection", async () => {
      const [alice, bob] = await Promise.all([owner(), owner()]);
      const { tokens } = await connect(app(), alice, { allProjects: true });
      const grant = await dataSource
        .getRepository(McpGrantEntity)
        .findOneByOrFail({ userId: alice.id });
      const asBob = authedAgent(app(), bob);
      expect((await asBob.get('/api/v1/mcp-connections')).body.connections).toEqual([]);
      expect((await asBob.delete(`/api/v1/mcp-connections/${grant.id}`)).status).toBe(404);
      expect((await mcpCall(app(), tokens.access_token)).status).toBe(200);
    });
  });

  it('lists connected apps in the account export, never tokens', async () => {
    const user = await owner();
    const { tokens } = await connect(app(), user, { allProjects: true, scopes: ['projects:read'] });
    const exported = await authedAgent(app(), user).get('/api/v1/me/export');
    expect(exported.status).toBe(200);
    expect(exported.body.connectedApps).toEqual([
      expect.objectContaining({
        app: 'Test Client',
        permissions: ['projects:read'],
        allProjects: true,
      }),
    ]);
    expect(JSON.stringify(exported.body)).not.toContain(tokens.access_token);
    const other = await owner();
    expect((await authedAgent(app(), other).get('/api/v1/me/export')).body).not.toHaveProperty(
      'connectedApps',
    );
  });
});
