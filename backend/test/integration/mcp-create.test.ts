import type { Client } from '@modelcontextprotocol/client';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ENTITIES,
  McpGrantEntity,
  McpGrantProjectEntity,
  McpToolCallEntity,
  ProjectEntity,
} from '../../src/database/entities';
import { EventBus } from '../../src/events/event-bus.service';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const code = (answer: Awaited<ReturnType<typeof callTool>>) =>
  (answer.body.error as { code?: string } | undefined)?.code;

/** MCP-SERVER-PLAN MC11.6: create_project, its grant, intake, first build and cap. */
describe('MCP create_project (MCP-SERVER-PLAN MC11.6)', () => {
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

  async function connected(pick: {
    projectIds?: string[];
    allProjects?: boolean;
    scopes?: string[];
  }) {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const existing = await projectFactory(dataSource)({
      userId: user.id,
      intakeCompletedAt: new Date(),
    });
    const { tokens } = await connect(testApp.app, user, {
      ...(pick.allProjects ? { allProjects: true } : { projectIds: [existing.id] }),
      ...(pick.scopes ? { scopes: pick.scopes } : {}),
    });
    const client = await mcpClient(testApp.app, tokens.access_token);
    clients.push(client);
    return { user, existing, client };
  }

  it('the request typed at sign-up waits for the AI (list_projects, read_messages); making the project clears it', async () => {
    const { user, client } = await connected({ allProjects: true });
    const http = authedAgent(testApp.app, user);
    // Too long or the wrong shape is refused.
    await http
      .put('/api/v1/mcp-connections/request')
      .send({ text: 'x'.repeat(4_001) })
      .expect(400);
    await http
      .put('/api/v1/mcp-connections/request')
      .send({ text: 'Family-run Italian restaurant in Leeds' })
      .expect(204);
    const listed = await callTool(client, 'list_projects', {});
    expect(listed.body.ownerRequest).toBe('Family-run Italian restaurant in Leeds');
    const read = await callTool(client, 'read_messages', {});
    expect(read.body).toEqual({ request: 'Family-run Italian restaurant in Leeds', messages: [] });
    await callTool(client, 'create_project', { name: 'Trattoria Rosa' });
    expect((await callTool(client, 'read_messages', {})).body.request).toBeNull();
    expect((await callTool(client, 'list_projects', {})).body.ownerRequest).toBeNull();
  });

  it('adds the new project to a picked-projects connection, which can work on it at once', async () => {
    const { user, client } = await connected({});
    const bus = testApp.app.get(EventBus);
    const before = (await bus.replay(user.id, '0-0')).length;
    const made = await callTool(client, 'create_project', {
      name: 'Salon Rose',
      tagline: 'Hair and nails in Leeds',
    });
    expect(made.isError).toBe(false);
    const projectId = made.body.projectId as string;
    // MF3.8: the owner's open builder hears of it, to open it.
    const events = (await bus.replay(user.id, '0-0')).slice(before).map((entry) => entry.event);
    expect(events).toContainEqual({
      type: 'mcp.project.created',
      projectId,
      name: 'Salon Rose',
      clientName: expect.any(String),
    });
    expect(made.body.dashboardUrl).toMatch(new RegExp(`/projects/${projectId}$`));
    const grant = await dataSource
      .getRepository(McpGrantEntity)
      .findOneByOrFail({ userId: user.id });
    expect(
      await dataSource
        .getRepository(McpGrantProjectEntity)
        .countBy({ grantId: grant.id, projectId }),
    ).toBe(1);
    const listed = await callTool(client, 'list_projects');
    expect((listed.body.projects as { id: string }[]).map((p) => p.id)).toContain(projectId);
    const project = await dataSource
      .getRepository(ProjectEntity)
      .findOneByOrFail({ id: projectId });
    expect(project.intakeCompletedAt).not.toBeNull();
    expect(project.siteSettings.tagline).toBe('Hair and nails in Leeds');
    expect(project.firstBuildCompletedAt).toBeNull();
    // The dashboard lists it (it counts as through intake).
    const dashboard = await authedAgent(testApp.app, user).get('/api/v1/projects');
    expect((dashboard.body.items as { id: string }[]).map((p) => p.id)).toContain(projectId);
    // The first outside save of the site's code is a finished first build (O30), as for the owner: any page,
    // section or component, not only a section (2026-12-08: ChatGPT built pages and the preview never showed them).
    const wrote = await callTool(client, 'write_file', {
      projectId,
      path: 'src/components/Badge.tsx',
      content: 'export function Badge() {\n  return <span>New</span>;\n}\n',
      expectedSha: null,
    });
    expect(wrote.isError).toBe(false);
    expect(
      (await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: projectId }))
        .firstBuildCompletedAt,
    ).not.toBeNull();
    const audit = await dataSource
      .getRepository(McpToolCallEntity)
      .findOneByOrFail({ tool: 'create_project' });
    expect(audit).toMatchObject({ ok: true, projectId });
  });

  it('works for an all-projects connection without a row, and stays out of other connections', async () => {
    const { user, existing, client } = await connected({ allProjects: true });
    const made = await callTool(client, 'create_project', { name: 'Pool Pros' });
    expect(made.isError).toBe(false);
    const projectId = made.body.projectId as string;
    expect(await dataSource.getRepository(McpGrantProjectEntity).countBy({ projectId })).toBe(0);
    expect((await callTool(client, 'get_project', { projectId })).isError).toBe(false);
    // Another connection of the same owner, limited to the older project, can't reach it.
    const { tokens } = await connect(testApp.app, user, { projectIds: [existing.id] });
    const other = await mcpClient(testApp.app, tokens.access_token);
    clients.push(other);
    expect(code(await callTool(other, 'get_project', { projectId }))).toBe('NOT_FOUND');
  });

  it('stops at the project cap with nothing made, and needs the write permission', async () => {
    const { user, client } = await connected({});
    const have = await dataSource.getRepository(ProjectEntity).countBy({ userId: user.id });
    for (let i = have; i < 50; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- fills the account past any plan's cap
      await projectFactory(dataSource)({ userId: user.id });
    }
    const before = await dataSource.getRepository(ProjectEntity).countBy({ userId: user.id });
    const refused = await callTool(client, 'create_project', { name: 'One too many' });
    expect(code(refused)).toBe('PROJECT_LIMIT');
    expect(await dataSource.getRepository(ProjectEntity).countBy({ userId: user.id })).toBe(before);
    const readOnly = await connected({ scopes: ['projects:read'] });
    const denied = await readOnly.client
      .callTool({ name: 'create_project', arguments: { name: 'Nope' } })
      .then((result) => (result as { isError?: boolean }).isError === true)
      .catch(() => true);
    expect(denied).toBe(true);
  });
});
