import { DataSource } from 'typeorm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES } from '../../src/database/entities';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** Every MCP-SERVER-PLAN route; each one answers 404 while `MCP_SERVER_ENABLED` is off (MC2). Grows with each step. */
const MCP_ROUTES: [method: 'get' | 'post' | 'delete', path: string][] = [
  ['post', '/mcp'],
  ['get', '/mcp'],
  ['delete', '/mcp'],
  ['get', '/.well-known/oauth-protected-resource'],
  ['get', '/.well-known/oauth-protected-resource/mcp'],
  ['get', '/.well-known/oauth-authorization-server'],
  ['get', '/api/v1/oauth/authorize'],
  ['post', '/api/v1/oauth/token'],
  ['post', '/api/v1/oauth/register'],
  ['post', '/api/v1/oauth/revoke'],
  ['get', '/api/v1/oauth/consent/some-request'],
  ['post', '/api/v1/oauth/consent/some-request'],
  ['get', '/api/v1/mcp-connections'],
  ['delete', '/api/v1/mcp-connections/0190a000-0000-7000-8000-000000000000'],
];

async function withFlag<T>(value: string | undefined, start: () => Promise<T>): Promise<T> {
  const previous = process.env.MCP_SERVER_ENABLED;
  if (value === undefined) delete process.env.MCP_SERVER_ENABLED;
  else process.env.MCP_SERVER_ENABLED = value;
  try {
    return await start();
  } finally {
    if (previous === undefined) delete process.env.MCP_SERVER_ENABLED;
    else process.env.MCP_SERVER_ENABLED = previous;
  }
}

describe('MCP server (MCP-SERVER-PLAN MC2)', () => {
  let off: TestApp;
  let on: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    off = await withFlag(undefined, () => createTestApp());
    on = await withFlag('true', () => createTestApp());
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await off.close();
    await on.close();
    await closeResetStateConnection();
  });

  it.each(MCP_ROUTES)('%s %s answers 404 with the flag off (the default)', async (method, path) => {
    const response = await request(off.app.getHttpServer())[method](path);
    expect(response.status).toBe(404);
  });

  it('leaves the API and other paths as they were', async () => {
    const server = off.app.getHttpServer();
    expect((await request(server).get('/api/v1/health')).status).toBe(200);
    expect((await request(server).get('/api/v1/mcp')).status).toBe(404);
    expect((await request(on.app.getHttpServer()).get('/.well-known/security.txt')).status).toBe(
      404,
    );
  });

  it('starts sign-in with a 401 that points at the protected resource metadata', async () => {
    const response = await request(on.app.getHttpServer())
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(response.status).toBe(401);
    expect(response.headers['www-authenticate']).toMatch(
      /^Bearer realm="OrngPages", resource_metadata="http:\/\/[^"]+\/\.well-known\/oauth-protected-resource\/mcp", scope="projects:read projects:write projects:publish"$/,
    );
  });

  it.each(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'])(
    'serves the protected resource metadata at %s',
    async (path) => {
      const response = await request(on.app.getHttpServer()).get(path);
      expect(response.status).toBe(200);
      const appUrl = process.env.APP_URL!.replace(/\/$/, '');
      expect(response.body).toEqual({
        resource: `${appUrl}/mcp`,
        authorization_servers: [appUrl],
        scopes_supported: ['projects:read', 'projects:write', 'projects:publish'],
        bearer_methods_supported: ['header'],
        resource_name: 'OrngPages',
      });
    },
  );
});
