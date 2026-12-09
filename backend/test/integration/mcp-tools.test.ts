import type { Client } from '@modelcontextprotocol/client';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES, McpToolCallEntity } from '../../src/database/entities';
import { projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect, mcpCall } from '../mcp/oauth-flow';
import { MAX_TOOL_LIST_BYTES } from '../../src/mcp/server/mcp-server.factory';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const TOOLS = [
  'list_projects',
  'read_messages',
  'get_handoff',
  'get_project',
  'list_files',
  'read_files',
  'search_files',
  'get_kit_reference',
  'run_check',
  'take_screenshot',
  'test_app',
  'edit_file',
  'write_file',
  'apply_changes',
  'delete_file',
  'undo',
  'post_message',
  'ask_owner',
  'request_secret',
  'write_handoff_note',
  'export_log',
  'list_records',
  'change_records',
  'enable_capability',
  'use_project_data',
  'update_business_details',
  'update_project',
  'set_site_icon',
  'search_photos',
  'list_images',
  'get_analytics',
  'list_contacts',
  'create_project',
  'publish_project',
  'connect_domain',
];

/** MCP-SERVER-PLAN MC6: the endpoint through the official client, and the read tools. */
describe('MCP tools (MCP-SERVER-PLAN MC6)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const clients: Client[] = [];

  beforeAll(async () => {
    const previous = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    testApp = await createTestApp();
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
    await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)));
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** An owner with two projects, one of them granted, and a client for it. */
  async function setup(era: 'legacy' | 'modern' = 'modern') {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    const [granted, other] = await Promise.all([
      projectFactory(dataSource)({ userId: user.id, name: 'Pool Pros' }),
      projectFactory(dataSource)({ userId: user.id, name: 'Not granted' }),
    ]);
    const { tokens } = await connect(testApp.app, user, { projectIds: [granted.id] });
    const client = await mcpClient(testApp.app, tokens.access_token, era);
    clients.push(client);
    return { user, granted, other, client, tokens };
  }

  it.each(['modern', 'legacy'] as const)(
    'lists the tools and resources to a %s client',
    async (era) => {
      const { client } = await setup(era);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(TOOLS);
      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: expect.any(Boolean),
          destructiveHint: expect.any(Boolean),
          idempotentHint: expect.any(Boolean),
          openWorldHint: expect.any(Boolean),
        });
        expect(tool.outputSchema).toBeDefined();
      }
      // MC11.8: one or two sentences each, saying when to use the tool.
      for (const tool of tools) {
        expect([tool.name, (tool.description ?? '').length <= 300]).toEqual([tool.name, true]);
        expect(tool.description).toMatch(/\.$/);
      }
      // MC11.Q3: every write is destructive (ChatGPT's rule: overwriting counts, undo doesn't change that).
      const destructive = tools
        .filter((tool) => tool.annotations?.destructiveHint)
        .map((tool) => tool.name);
      expect(destructive.toSorted()).toEqual(
        [
          'apply_changes',
          'delete_file',
          'edit_file',
          'undo',
          'write_file',
          // MF6: overwriting saved values counts too.
          'change_records',
          'connect_domain',
          'update_business_details',
          'update_project',
          'set_site_icon',
          // It replaces the live version, and the shared data files (MC11.Q3).
          'publish_project',
          'use_project_data',
        ].toSorted(),
      );
      // MF6.8: the whole list stays small enough for every app (Claude and ChatGPT load it into each turn).
      expect(JSON.stringify(tools).length).toBeLessThan(MAX_TOOL_LIST_BYTES);
      const { resources } = await client.listResources();
      expect(resources.map((resource) => resource.uri)).toContain(
        'orngpages://guide/building-sites',
      );
      const guide = await client.readResource({ uri: 'orngpages://guide/building-sites' });
      expect((guide.contents[0] as { text: string }).text).toContain('# Building OrngPages sites');
      // MC11.1: who and what this connection is comes with the project list.
      const listed = await callTool(client, 'list_projects');
      expect(listed).toMatchObject({
        isError: false,
        body: {
          app: 'Test Client',
          projectAccess: 'picked',
          account: { email: expect.stringMatching(/^o\*\*\*@example\.com$/) },
        },
      });
      expect((listed.body.projects as unknown[]).length).toBe(1);
    },
  );

  it('shows only the granted projects, and the same not-found for everything else', async () => {
    const { client, granted, other } = await setup();
    const stranger = await userFactory(dataSource)({ features: ['mcp'] });
    const theirs = await projectFactory(dataSource)({ userId: stranger.id });
    const listed = await callTool(client, 'list_projects');
    expect((listed.body.projects as { id: string }[]).map((p) => p.id)).toEqual([granted.id]);
    const project = await callTool(client, 'get_project', { projectId: granted.id });
    expect(project.isError).toBe(false);
    expect(project.body).toMatchObject({
      id: granted.id,
      name: 'Pool Pros',
      publish: { status: 'DRAFT', latest: null },
      preview: { url: expect.stringMatching(/preview/) },
    });
    // MC11.1: the recent changes, who made them, newest first (the conversion that turned the project into code).
    const changes = project.body.recentChanges as {
      by: string;
      versionId: string;
      undone: boolean;
    }[];
    expect(changes.length).toBeGreaterThan(0);
    expect(changes[0]).toMatchObject({ by: 'platform', undone: false });
    const notFound = [other.id, theirs.id, '0190a000-0000-7000-8000-000000000000'];
    for (const projectId of notFound) {
      // oxlint-disable-next-line no-await-in-loop -- three cases in order
      const answer = await callTool(client, 'get_project', { projectId });
      expect(answer).toMatchObject({
        isError: true,
        body: { error: expect.objectContaining({ code: 'NOT_FOUND' }) },
      });
    }
    const bad = await callTool(client, 'get_project', { projectId: 'not-a-uuid' });
    expect(bad.isError).toBe(true);
  });

  it('lists and reads files with their sha, and refuses paths outside the project', async () => {
    const { client, granted } = await setup();
    const listed = await callTool(client, 'list_files', { projectId: granted.id });
    const files = listed.body.files as { path: string; sha: string; readOnly: boolean }[];
    const site = files.find((file) => file.path === 'site.json')!;
    expect(site.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(files.find((file) => file.path === 'package.json')?.readOnly).toBe(true);
    const read = await callTool(client, 'read_files', {
      projectId: granted.id,
      paths: 'site.json',
    });
    const [first] = read.body.files as {
      path: string;
      sha: string;
      fromLine: number;
      content: string;
    }[];
    expect(first).toMatchObject({ path: 'site.json', sha: site.sha, fromLine: 1 });
    expect(JSON.parse(first!.content)).toHaveProperty('pages');
    // MC11.1: several at once, a missing one listed apart.
    const several = await callTool(client, 'read_files', {
      projectId: granted.id,
      paths: ['site.json', 'theme.json', 'nope.tsx'],
    });
    expect((several.body.files as { path: string }[]).map((f) => f.path)).toEqual([
      'site.json',
      'theme.json',
    ]);
    expect(several.body.missing).toEqual(['nope.tsx']);
    const tooMany = await callTool(client, 'read_files', {
      projectId: granted.id,
      paths: Array.from({ length: 11 }, (_, i) => `src/f${i}.tsx`),
    });
    expect(tooMany.isError).toBe(true);
    const pagedMany = await callTool(client, 'read_files', {
      projectId: granted.id,
      paths: ['site.json', 'theme.json'],
      offset: 2,
    });
    expect((pagedMany.body.error as { code: string }).code).toBe('BAD_INPUT');
    for (const path of [
      '../secrets.json',
      '/etc/passwd',
      'src/../../x',
      '.env',
      'src\\a.tsx',
      '%2e%2e/x',
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- a few cases in order
      const answer = await callTool(client, 'read_files', { projectId: granted.id, paths: [path] });
      expect(answer.isError).toBe(true);
      expect((answer.body.error as { code: string }).code).toBe('BAD_INPUT');
    }
    const missing = await callTool(client, 'read_files', {
      projectId: granted.id,
      paths: 'nope.tsx',
    });
    expect((missing.body.error as { code: string }).code).toBe('NOT_FOUND');
  });

  it('keeps an audit row per call with no arguments or contents', async () => {
    const { client, granted } = await setup();
    await callTool(client, 'read_files', { projectId: granted.id, paths: 'site.json' });
    await callTool(client, 'get_project', { projectId: '0190a000-0000-7000-8000-000000000000' });
    const rows = await dataSource
      .getRepository(McpToolCallEntity)
      .find({ order: { createdAt: 'ASC' } });
    expect(rows.map((row) => [row.tool, row.ok, row.errorCode])).toEqual([
      ['read_files', true, null],
      ['get_project', false, 'NOT_FOUND'],
    ]);
    expect(rows[0]!.projectId).toBe(granted.id);
    expect(Object.keys(rows[0]!).toSorted()).toEqual(
      [
        'createdAt',
        'durationMs',
        'errorCode',
        'grantId',
        'id',
        'ok',
        'projectId',
        'tool',
        'userId',
      ].toSorted(),
    );
  });

  it('refuses a request from another website (Origin) and an oversized body', async () => {
    const { tokens } = await setup();
    const foreign = await mcpCall(testApp.app, tokens.access_token).set(
      'Origin',
      'https://evil.example',
    );
    expect(foreign.status).toBe(403);
    const huge = await mcpCall(testApp.app, tokens.access_token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: { pad: 'x'.repeat(1_100_000) } },
    });
    expect(huge.status).toBe(413);
  });
});
