import type { Client } from '@modelcontextprotocol/client';
import type { ServerEvent } from '@repo/shared';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES } from '../../src/database/entities';
import { EventBus } from '../../src/events/event-bus.service';
import { McpServerFactory } from '../../src/mcp/server/mcp-server.factory';
import { PublishProcessingModule } from '../../src/publishing/publish-processing.module';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const NOTE = (text: string) => `export default function Note() {
  return <p>${text}</p>;
}
`;

async function shaOf(client: Client, projectId: string, path: string): Promise<string> {
  const listed = await callTool(client, 'list_files', { projectId });
  return (listed.body.files as { path: string; sha: string }[]).find((f) => f.path === path)!.sha;
}

const changed = (projectId: string, ...parts: string[]) => ({
  type: 'project.changed',
  projectId,
  parts,
});

/**
 * MCP-FIRST-PLAN MF5: every tool's effect reaches the owner's open screens at once, through their live event stream
 * (`EventBus`, the same Redis stream `/events` replays from).
 */
describe('MCP effects live in the dashboard (MCP-FIRST-PLAN MF5)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let bus: EventBus;
  const clients: Client[] = [];

  beforeAll(async () => {
    const previous = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    testApp = await createTestApp({ imports: [PublishProcessingModule] });
    if (previous === undefined) delete process.env.MCP_SERVER_ENABLED;
    else process.env.MCP_SERVER_ENABLED = previous;
    bus = testApp.app.get(EventBus);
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

  /** Everything sent to the owner since the last call (the stream keeps it for an hour). */
  function stream(userId: string) {
    let seen = 0;
    return async (): Promise<ServerEvent[]> => {
      const all = (await bus.replay(userId, '0-0')).map((entry) => entry.event);
      const fresh = all.slice(seen);
      seen = all.length;
      return fresh;
    };
  }

  async function setup(options: { allProjects?: boolean } = {}) {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: user.id });
    const { tokens } = await connect(
      testApp.app,
      user,
      options.allProjects ? { allProjects: true } : { projectIds: [project.id] },
    );
    const client = await mcpClient(testApp.app, tokens.access_token);
    clients.push(client);
    return { user, project, client };
  }

  it('every write declares what it changes; reads declare nothing', () => {
    const tools = testApp.app.get(McpServerFactory).tools();
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect([tool.name, tool.effects.length > 0]).toEqual([
        tool.name,
        !tool.annotations.readOnlyHint,
      ]);
    }
  });

  it('a project made by an app shows in "Your sites" at once', async () => {
    const { user, client } = await setup({ allProjects: true });
    const next = stream(user.id);
    await next();
    const created = await callTool(client, 'create_project', { name: 'Pool Pros' });
    expect(created.isError).toBe(false);
    // MF3.8: an open builder opens it. MF4: and the new project's log gets the line "Created the project".
    expect(await next()).toEqual([
      { type: 'projects.changed' },
      {
        type: 'mcp.project.created',
        projectId: created.body.projectId,
        name: 'Pool Pros',
        clientName: expect.any(String),
      },
      changed(created.body.projectId as string, 'log'),
    ]);
    // The list the owner's screen refetches has it.
    const list = await authedAgent(testApp.app, user).get('/api/v1/projects');
    expect((list.body.items as { name: string }[]).map((p) => p.name)).toContain('Pool Pros');
  });

  it('every file change, and undo, refreshes the project; the first write also shows the app at work', async () => {
    const { user, project, client } = await setup();
    const next = stream(user.id);
    await next();
    const path = 'src/components/Note.tsx';
    const written = await callTool(client, 'write_file', {
      projectId: project.id,
      path,
      content: NOTE('First'),
      expectedSha: null,
      summary: 'Added a note',
    });
    expect(written.isError).toBe(false);
    const afterWrite = await next();
    expect(afterWrite).toContainEqual({ type: 'mcp.lease.updated', projectId: project.id });
    expect(afterWrite).toContainEqual(changed(project.id, 'code'));

    await callTool(client, 'edit_file', {
      projectId: project.id,
      path,
      oldText: 'First',
      newText: 'Second',
      expectedSha: await shaOf(client, project.id, path),
    });
    // The lease is renewed, not taken again: no second "an app is changing this" event.
    // MF4: the code, then the log's activity line (the same entry, grown).
    expect((await next()).filter((event) => event.type !== 'page.updated')).toEqual([
      changed(project.id, 'code'),
      changed(project.id, 'log'),
    ]);

    await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Another note',
      changes: [
        {
          kind: 'write',
          path: 'src/components/Other.tsx',
          content: NOTE('Other'),
          expectedSha: null,
        },
      ],
    });
    expect(await next()).toContainEqual(changed(project.id, 'code'));

    await callTool(client, 'delete_file', {
      projectId: project.id,
      path,
      expectedSha: await shaOf(client, project.id, path),
    });
    expect(await next()).toContainEqual(changed(project.id, 'code'));

    const undone = await callTool(client, 'undo', { projectId: project.id });
    expect(undone.isError).toBe(false);
    expect(await next()).toContainEqual(changed(project.id, 'code'));
  });

  it('reads and refused writes send nothing', async () => {
    const { user, project, client } = await setup();
    const next = stream(user.id);
    await next();
    await callTool(client, 'list_projects');
    await callTool(client, 'get_project', { projectId: project.id });
    await callTool(client, 'read_files', { projectId: project.id, paths: 'site.json' });
    await callTool(client, 'run_check', { projectId: project.id });
    const refused = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/components/Broken.tsx',
      content: 'export default function Broken() { return <p>{notDefined}</p>; }\n',
      expectedSha: null,
      summary: 'Broken',
    });
    expect(refused.isError).toBe(true);
    // Only the log: once as the app starts working (MF4.9), once for the check's line (MF4). Nothing else changes.
    expect((await next()).filter((event) => event.type === 'project.changed')).toEqual([
      changed(project.id, 'log'),
      changed(project.id, 'log'),
    ]);
  });

  it('publishing refreshes the live state', async () => {
    const { user, project, client } = await setup();
    const next = stream(user.id);
    await next();
    const published = await callTool(client, 'publish_project', {
      projectId: project.id,
      confirm: true,
    });
    expect(published.isError).toBe(false);
    expect(await next()).toContainEqual(changed(project.id, 'publish'));
  });

  it("the owner's Take over and the app's connection reach every open tab", async () => {
    const { user, project, client } = await setup();
    const next = stream(user.id);
    // Connecting sent "approved" and "first token" to the owner.
    expect((await next()).filter((event) => event.type === 'mcp.connection.updated')).toHaveLength(
      2,
    );
    await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/components/Note.tsx',
      content: NOTE('Hi'),
      expectedSha: null,
      summary: 'Added a note',
    });
    await next();
    const owner = authedAgent(testApp.app, user);
    await owner.post(`/api/v1/mcp-connections/projects/${project.id}/take-over`).expect(204);
    // MF4: the log notes it too ("You took over from …").
    expect(await next()).toEqual([
      { type: 'mcp.lease.updated', projectId: project.id },
      changed(project.id, 'log'),
    ]);
    const log = await owner.get(`/api/v1/projects/${project.id}/log`).expect(200);
    expect(
      (log.body as { entries: { author: string; text: string }[] }).entries.at(-1),
    ).toMatchObject({
      author: 'SYSTEM',
      text: expect.stringMatching(/^You took over from Test Client\./),
    });

    const { connections } = (await owner.get('/api/v1/mcp-connections')).body as {
      connections: { id: string }[];
    };
    await owner.delete(`/api/v1/mcp-connections/${connections[0]!.id}`).expect(204);
    expect(await next()).toEqual([{ type: 'mcp.connection.updated', grantId: connections[0]!.id }]);
  });

  it("renaming or deleting a project in the dashboard updates the owner's other tabs", async () => {
    const user = await userFactory(dataSource)({});
    const project = await projectFactory(dataSource)({ userId: user.id });
    const next = stream(user.id);
    const owner = authedAgent(testApp.app, user);
    const renamed = await owner.patch(`/api/v1/projects/${project.id}`).send({ name: 'New name' });
    expect(renamed.status).toBeLessThan(300);
    expect(await next()).toContainEqual({ type: 'projects.changed' });
    await owner.delete(`/api/v1/projects/${project.id}`);
    expect(await next()).toContainEqual({ type: 'projects.changed' });
  });
});
