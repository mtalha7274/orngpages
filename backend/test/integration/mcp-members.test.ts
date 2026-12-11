import type { Client } from '@modelcontextprotocol/client';
import type { ProjectRight } from '@repo/shared';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES, ProjectLogEntryEntity } from '../../src/database/entities';
import { ProjectAccess } from '../../src/edition/ports';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { FakeTeamAccess } from '../fakes/fake-team-access';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect, pkcePair, registerClient, startAuthorize } from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const DEVELOPER: ProjectRight[] = ['view', 'chat', 'edit', 'code', 'secrets'];
const EDITOR: ProjectRight[] = ['view', 'chat', 'edit'];

type Answer = Awaited<ReturnType<typeof callTool>>;
const code = (answer: Answer) => (answer.body.error as { code?: string } | undefined)?.code;

/**
 * TEAMS-PLAN TM1.2: someone a project is shared with works on it from their own AI over MCP. A Developer's AI lists,
 * reads and changes it, as theirs in the owner's timeline; the switches the owner left off (publishing, customers'
 * data) are refused; an Editor's AI and a stranger's don't reach it; removing the person ends it on the next call.
 */
describe("a member's own AI on a shared project (TEAMS-PLAN TM1.2)", () => {
  const access = new FakeTeamAccess();
  let testApp: TestApp;
  let dataSource: DataSource;
  const clients: Client[] = [];

  beforeAll(async () => {
    testApp = await createTestApp({
      env: { MCP_SERVER_ENABLED: 'true' },
      overrides: [[ProjectAccess, access]],
    });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    access.dataSource = dataSource;
    await resetState(dataSource);
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((open) => open.close().catch(() => undefined)));
    access.shares.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** An owner on a paid plan with one project, and a member on Free (the owner pays) it's shared with. */
  async function setup(rights: ProjectRight[]) {
    const owner = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(owner.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: owner.id, name: 'Shared Site' });
    const member = await userFactory(dataSource)({ features: ['mcp'] });
    access.shares.set(`${project.id}:${member.id}`, new Set(rights));
    return { owner, project, member };
  }

  async function client(token: string): Promise<Client> {
    const made = await mcpClient(testApp.app, token);
    clients.push(made);
    return made;
  }

  it("lists, reads and changes the project, and the owner's timeline names the member", async () => {
    const { owner, project, member } = await setup(DEVELOPER);
    // The consent page offers the shared project, and picking it is allowed.
    const { tokens } = await connect(testApp.app, member, { projectIds: [project.id] });
    const ai = await client(tokens.access_token);

    const listed = await callTool(ai, 'list_projects');
    expect(listed.body.projects).toEqual([
      expect.objectContaining({ id: project.id, sharedBy: 'Pat', yourRights: DEVELOPER }),
    ]);

    const got = await callTool(ai, 'get_project', { projectId: project.id });
    expect(got.isError).toBe(false);
    const home = (got.body.pages as { file: string }[])[0]!.file;
    const read = await callTool(ai, 'read_files', { projectId: project.id, paths: home });
    const file = (read.body.files as { content: string; sha: string }[])[0]!;
    const changed = await callTool(ai, 'apply_changes', {
      projectId: project.id,
      summary: 'A note in the code',
      changes: [
        {
          kind: 'write',
          path: home,
          content: `// Changed by the member's AI\n${file.content}`,
          expectedSha: file.sha,
        },
      ],
    });
    expect(changed.isError).toBe(false);

    const entries = await dataSource
      .getRepository(ProjectLogEntryEntity)
      .find({ where: { projectId: project.id, kind: 'ACTIVITY' } });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.actorUserId === member.id)).toBe(true);
    const page = await authedAgent(testApp.app, owner)
      .get(`/api/v1/projects/${project.id}/log`)
      .expect(200);
    const activity = (page.body.entries as { kind: string; actorName?: string }[]).find(
      (entry) => entry.kind === 'ACTIVITY',
    );
    expect(activity).toHaveProperty('actorName');
    // The owner sees the member's AI among the project's connections.
    expect(page.body.connections).toHaveLength(1);
  });

  it("refuses what the owner left off: publishing, customers' data, the owner's own settings", async () => {
    const { project, member } = await setup(DEVELOPER);
    // The connection may read contacts: the member's own switch is what refuses them.
    const { tokens } = await connect(testApp.app, member, {
      allProjects: true,
      scopes: ['projects:read', 'projects:write', 'projects:publish', 'contacts:read'],
    });
    const ai = await client(tokens.access_token);

    const published = await callTool(ai, 'publish_project', {
      projectId: project.id,
      confirm: true,
    });
    expect(code(published)).toBe('FORBIDDEN_RIGHT');
    expect(published.body.error).toMatchObject({ right: 'publish' });
    const contacts = await callTool(ai, 'list_contacts', { projectId: project.id });
    expect(code(contacts)).toBe('FORBIDDEN_RIGHT');
    const renamed = await callTool(ai, 'update_project', { projectId: project.id, name: 'Mine' });
    expect(code(renamed)).toBe('FORBIDDEN_RIGHT');

    // Turned on by the owner, publishing gets past the right (and on to the plan's own checks).
    access.shares.set(`${project.id}:${member.id}`, new Set([...DEVELOPER, 'publish']));
    const allowed = await callTool(ai, 'publish_project', { projectId: project.id, confirm: true });
    expect(code(allowed)).not.toBe('FORBIDDEN_RIGHT');
  });

  it("doesn't reach the project for an Editor's AI, and stops on the next call once removed", async () => {
    const { project, member } = await setup(EDITOR);
    const { tokens } = await connect(testApp.app, member, { allProjects: true });
    const ai = await client(tokens.access_token);

    expect((await callTool(ai, 'list_projects')).body.projects).toEqual([]);
    const asEditor = await callTool(ai, 'get_project', { projectId: project.id });
    expect(code(asEditor)).toBe('FORBIDDEN_RIGHT');
    expect(asEditor.body.error).toMatchObject({ right: 'code' });

    access.shares.set(`${project.id}:${member.id}`, new Set(DEVELOPER));
    expect((await callTool(ai, 'get_project', { projectId: project.id })).isError).toBe(false);
    access.shares.delete(`${project.id}:${member.id}`);
    expect(code(await callTool(ai, 'get_project', { projectId: project.id }))).toBe('NOT_FOUND');
  });

  it("won't let a stranger pick someone else's project on the consent page", async () => {
    const { project } = await setup(DEVELOPER);
    const stranger = await userFactory(dataSource)({ features: ['mcp'] });
    const clientId = await registerClient(testApp.app);
    const requestId = await startAuthorize(testApp.app, clientId, pkcePair().challenge, {});
    const agent = authedAgent(testApp.app, stranger);
    const view = await agent.get(`/api/v1/oauth/consent/${requestId}`).expect(200);
    expect(view.body.projects).toEqual([]);
    await agent
      .post(`/api/v1/oauth/consent/${requestId}`)
      .send({ nonce: view.body.nonce, approve: true, projectIds: [project.id] })
      .expect(404);
  });
});
