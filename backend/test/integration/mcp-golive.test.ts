import request from 'supertest';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ENTITIES,
  McpClientEntity,
  McpGrantEntity,
  McpTokenEntity,
} from '../../src/database/entities';
import { hashToken, newToken } from '../../src/mcp/oauth/tokens';
import { TOKENS_PER_GRANT_MINUTE } from '../../src/mcp/oauth/oauth.service';
import { authedAgent, userFactory } from '../factories';
import { CIMD_FETCHER, type CimdFetcher } from '../../src/mcp/oauth/oauth-clients.service';
import { mcpClient } from '../mcp/mcp-client';
import {
  approve,
  connect,
  pkcePair,
  REDIRECT,
  startAuthorize,
  tokenRequest,
} from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const SHARED_CLIENT = 'https://chatgpt.com/oauth/client.json';

/** ChatGPT's metadata document, served to our CIMD fetch (tests can't reach chatgpt.com). */
const cimdFetcher: CimdFetcher = (url) =>
  url === SHARED_CLIENT
    ? Promise.resolve({
        finalUrl: url,
        body: JSON.stringify({
          client_id: SHARED_CLIENT,
          client_name: 'ChatGPT',
          redirect_uris: [REDIRECT],
        }),
      })
    : Promise.reject(new Error('unreachable'));

/** MCP-SERVER-PLAN MC12: what going live needs (section 16.2's gaps). */
describe('MCP going live (MCP-SERVER-PLAN MC12)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    testApp = await createTestApp({
      overrides: [[CIMD_FETCHER, cimdFetcher]],
      env: { MCP_SERVER_ENABLED: 'true' },
    });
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
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** A metadata-document client every user of a host shares (as ChatGPT's and Claude's are), already fetched. */
  async function sharedClient(): Promise<McpClientEntity> {
    return dataSource.getRepository(McpClientEntity).save(
      dataSource.getRepository(McpClientEntity).create({
        clientId: SHARED_CLIENT,
        kind: 'cimd',
        name: 'ChatGPT',
        redirectUris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        metadataFetchedAt: new Date(),
      }),
    );
  }

  /** One owner's connection with a live refresh token; the raw token. */
  async function connection(
    client: McpClientEntity,
  ): Promise<{ grantId: string; refresh: string }> {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    const grant = await dataSource.getRepository(McpGrantEntity).save(
      dataSource.getRepository(McpGrantEntity).create({
        userId: user.id,
        clientId: client.id,
        scopes: ['projects:read'],
        allProjects: true,
      }),
    );
    const refresh = newToken('refresh');
    await dataSource.getRepository(McpTokenEntity).insert({
      id: uuidv7(),
      grantId: grant.id,
      kind: 'refresh',
      tokenHash: hashToken(refresh),
      familyId: uuidv7(),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    return { grantId: grant.id, refresh };
  }

  const refreshWith = (refresh: string) =>
    tokenRequest(testApp.app, {
      grant_type: 'refresh_token',
      client_id: SHARED_CLIENT,
      refresh_token: refresh,
    });

  it('limits token requests per connection, not per shared client id (MC12.4)', async () => {
    const client = await sharedClient();
    const owners: { grantId: string; refresh: string }[] = [];
    for (let i = 0; i <= TOKENS_PER_GRANT_MINUTE; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one owner at a time
      owners.push(await connection(client));
    }
    // One refresh each, from more owners than the per-connection limit: none is refused.
    const answers: Awaited<ReturnType<typeof refreshWith>>[] = [];
    for (let i = 0; i < owners.length; i += 10) {
      const batch = owners.slice(i, i + 10).map((owner) => refreshWith(owner.refresh));
      // oxlint-disable-next-line no-await-in-loop -- in batches of 10, so the test server keeps up
      const done = await Promise.all(batch);
      answers.push(...done);
    }
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 200));
    // One connection refreshing again and again hits its own limit.
    let refresh = (answers[0]!.body as { refresh_token: string }).refresh_token;
    let last = answers[0]!;
    for (let i = 1; i <= TOKENS_PER_GRANT_MINUTE; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each refresh uses the token the previous one returned
      last = await refreshWith(refresh);
      if (last.status !== 200) break;
      refresh = (last.body as { refresh_token: string }).refresh_token;
    }
    expect(last.status).toBe(429);
    expect(last.body).toMatchObject({ error: 'slow_down' });
    // The refused token wasn't spent: it still works once the minute is over (not treated as reuse).
    const row = await dataSource
      .getRepository(McpTokenEntity)
      .findOneByOrFail({ tokenHash: hashToken(refresh) });
    expect(row.usedAt).toBeNull();
    expect(row.revokedAt).toBeNull();
  }, 60_000);

  it("hosts' shared addresses aren't held to the global per-IP limit on MCP routes (MC12.4)", async () => {
    const server = testApp.app.getHttpServer();
    const answers = await Promise.all([
      request(server).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      request(server).get('/.well-known/oauth-authorization-server'),
      request(server)
        .post('/api/v1/oauth/token')
        .type('form')
        .send({ grant_type: 'refresh_token' }),
    ]);
    for (const answer of answers) {
      expect(answer.headers['x-ratelimit-limit']).toBeUndefined();
    }
    // The owner's own pages (consent, Connected apps) keep it.
    const consent = await request(server).get('/api/v1/mcp-connections');
    expect(consent.headers['x-ratelimit-limit']).toBeDefined();
  });

  it('every tool declares the scope it needs (MC12.6)', async () => {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    const { tokens } = await connect(testApp.app, user, { allProjects: true });
    const client = await mcpClient(testApp.app, tokens.access_token);
    const { tools } = await client.listTools();
    for (const tool of tools) {
      const meta = tool['_meta'] as { securitySchemes?: { type: string; scopes: string[] }[] };
      const schemes = meta.securitySchemes;
      expect([tool.name, schemes?.[0]?.type, schemes?.[0]?.scopes.length]).toEqual([
        tool.name,
        'oauth2',
        1,
      ]);
    }
    await client.close();
  });

  it("offers the missing permission when ChatGPT reconnects with its usual set, and stops asking once it's left off (2026-12-15)", async () => {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    const project = '0190a000-0000-7000-8000-000000000000';
    // Connects ChatGPT the way it does: the default permissions asked, the ones on the consent page picked.
    const connectChatGpt = async (scopes: string[]) => {
      const { verifier, challenge } = pkcePair();
      const requestId = await startAuthorize(testApp.app, SHARED_CLIENT, challenge);
      const view = await authedAgent(testApp.app, user).get(`/api/v1/oauth/consent/${requestId}`);
      const offered = (view.body.scopes as { id: string }[]).map((scope) => scope.id);
      const back = await approve(testApp.app, user, requestId, { allProjects: true, scopes });
      const exchanged = await tokenRequest(testApp.app, {
        grant_type: 'authorization_code',
        client_id: SHARED_CLIENT,
        code: back.searchParams.get('code')!,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      });
      const client = await mcpClient(
        testApp.app,
        (exchanged.body as { access_token: string }).access_token,
      );
      return { offered, client };
    };
    const listContacts = async (client: Awaited<ReturnType<typeof mcpClient>>) =>
      (await client.callTool({ name: 'list_contacts', arguments: { projectId: project } })) as {
        isError?: boolean;
        ['_meta']?: Record<string, unknown>;
        content: { type: string; text: string }[];
      };
    const base = ['projects:read', 'projects:write', 'projects:publish'];

    const first = await connectChatGpt(base);
    expect(first.offered).toEqual(base);
    expect((await listContacts(first.client))['_meta']?.['mcp/www_authenticate']).toBeDefined();

    // ChatGPT asks again for only its usual three: the consent page still offers contacts:read (unticked, MF6.6).
    const ticked = await connectChatGpt([...base, 'contacts:read']);
    expect(ticked.offered).toEqual([...base, 'contacts:read']);
    const allowed = await listContacts(ticked.client);
    expect(allowed['_meta']?.['mcp/www_authenticate']).toBeUndefined();
    expect(allowed.content[0]!.text).not.toContain('FORBIDDEN_SCOPE');
    await ticked.client.close();

    // Asked again (the first connection still lacks it), and this time the owner leaves it off: no Reconnect again,
    // a plain answer the AI can pass on.
    expect((await listContacts(first.client))['_meta']?.['mcp/www_authenticate']).toBeDefined();
    await first.client.close();
    const leftOff = await connectChatGpt(base);
    expect(leftOff.offered).toEqual([...base, 'contacts:read']);
    const declined = await listContacts(leftOff.client);
    expect(declined.isError).toBe(true);
    expect(declined['_meta']?.['mcp/www_authenticate']).toBeUndefined();
    expect(declined.content[0]!.text).toContain('left \\"contacts:read\\" off');
    await leftOff.client.close();
  });

  it('asks ChatGPT for a missing permission in the tool result, and Claude-style apps with an HTTP 403 (MC12.5)', async () => {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    // ChatGPT: its metadata document, the default permissions (no contacts).
    const { verifier, challenge } = pkcePair();
    const requestId = await startAuthorize(testApp.app, SHARED_CLIENT, challenge);
    // MC12.8: the consent page knows ChatGPT.
    const view = await authedAgent(testApp.app, user).get(`/api/v1/oauth/consent/${requestId}`);
    expect(view.body.client).toMatchObject({ name: 'ChatGPT', verified: true });
    const back = await approve(testApp.app, user, requestId, { allProjects: true });
    const exchanged = await tokenRequest(testApp.app, {
      grant_type: 'authorization_code',
      client_id: SHARED_CLIENT,
      code: back.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
    });
    const chatgpt = await mcpClient(
      testApp.app,
      (exchanged.body as { access_token: string }).access_token,
    );
    const project = '0190a000-0000-7000-8000-000000000000';
    const answer = (await chatgpt.callTool({
      name: 'list_contacts',
      arguments: { projectId: project },
    })) as { isError?: boolean; _meta?: Record<string, unknown> };
    expect(answer.isError).toBe(true);
    const meta = answer['_meta'] ?? {};
    const [challengeText] = meta['mcp/www_authenticate'] as string[];
    expect(challengeText).toMatch(/^Bearer /);
    expect(challengeText).toContain('error="insufficient_scope"');
    expect(challengeText).toContain('error_description="');
    // Every permission it has plus the missing one, so the new connection loses none (2026-12-15).
    expect(challengeText).toContain(
      'scope="projects:read projects:write projects:publish contacts:read"',
    );
    expect(challengeText).toContain('resource_metadata="');
    await chatgpt.close();
    // A DCR app (Claude Code, Cursor, VS Code): the SDK's HTTP 403, which the official client reports.
    const { tokens } = await connect(testApp.app, user, { allProjects: true });
    const other = await mcpClient(testApp.app, tokens.access_token);
    const refused = await other
      .callTool({ name: 'list_contacts', arguments: { projectId: project } })
      .then(() => null)
      .catch((error: Error) => error);
    expect(String(refused)).toMatch(/[Ii]nsufficient scope/);
    await other.close();
  });

  it('publishes the HTTPS issuer and resource exactly, as on orngpages.com', async () => {
    const live = await createTestApp({
      env: { MCP_SERVER_ENABLED: 'true', APP_URL: 'https://app.example.test' },
    });
    try {
      const server = live.app.getHttpServer();
      const resource = await request(server).get('/.well-known/oauth-protected-resource/mcp');
      expect(resource.body).toMatchObject({
        resource: 'https://app.example.test/mcp',
        authorization_servers: ['https://app.example.test'],
      });
      const issuer = await request(server).get('/.well-known/oauth-authorization-server');
      expect(issuer.body).toMatchObject({
        issuer: 'https://app.example.test',
        authorization_endpoint: 'https://app.example.test/api/v1/oauth/authorize',
        token_endpoint: 'https://app.example.test/api/v1/oauth/token',
      });
      const challenge = await request(server)
        .post('/mcp')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(challenge.headers['www-authenticate']).toContain(
        'resource_metadata="https://app.example.test/.well-known/oauth-protected-resource/mcp"',
      );
    } finally {
      await live.close();
    }
  });

  it("answers ChatGPT's domain check with the token as plain text, and 404 without one (MC14.6)", async () => {
    const missing = await request(testApp.app.getHttpServer()).get(
      '/.well-known/openai-apps-challenge',
    );
    expect(missing.status).toBe(404);
    const live = await createTestApp({
      env: { MCP_SERVER_ENABLED: 'true', OPENAI_APPS_CHALLENGE: 'token-from-openai' },
    });
    try {
      const answer = await request(live.app.getHttpServer()).get(
        '/.well-known/openai-apps-challenge',
      );
      expect([answer.status, answer.headers['content-type'], answer.text]).toEqual([
        200,
        'text/plain; charset=utf-8',
        'token-from-openai',
      ]);
    } finally {
      await live.close();
    }
  });
});
