import type { Client } from '@modelcontextprotocol/client';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentRunEntity,
  AgentSessionEntity,
  CodeVersionEntity,
  ENTITIES,
  ProjectEntity,
} from '../../src/database/entities';
import {
  authedAgent,
  planFactory,
  projectFactory,
  sectionFactory,
  userFactory,
} from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { EntitlementService } from '../../src/plans/entitlement.service';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const SECTION = (heading: string) => `export default function Faq() {
  return (
    <section data-section-id="faq" className="faq">
      <h2>${heading}</h2>
    </section>
  );
}
`;

type Answer = Awaited<ReturnType<typeof callTool>>;
const code = (answer: Answer) => (answer.body.error as { code?: string } | undefined)?.code;

async function shaOf(client: Client, projectId: string, path: string): Promise<string | null> {
  const listed = await callTool(client, 'list_files', { projectId });
  return (
    (listed.body.files as { path: string; sha: string }[]).find((f) => f.path === path)?.sha ?? null
  );
}

async function homePage(client: Client, projectId: string): Promise<string> {
  const project = await callTool(client, 'get_project', { projectId });
  return (project.body.pages as { path: string; file: string }[])[0]!.file;
}

/** A file's current text, through the read tool. */
async function readText(client: Client, projectId: string, path: string): Promise<string> {
  const read = await callTool(client, 'read_files', { projectId, paths: path });
  return (read.body.files as { content: string }[])[0]!.content;
}

/** MCP-SERVER-PLAN MC7: writing through the code store, the build gate, history and undo, and one writer at a time. */
describe('MCP write tools (MCP-SERVER-PLAN MC7)', () => {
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

  /** A site with real sections (navbar, hero, contact form, footer), as the agent tests use. */
  async function withSections(projectId: string): Promise<void> {
    for (const [order, type] of (['navbar', 'hero', 'contact-form', 'footer'] as const).entries()) {
      // oxlint-disable-next-line no-await-in-loop -- four rows, in order
      await sectionFactory(dataSource)({ projectId, type, order });
    }
  }

  async function setup(options: { scopes?: string[]; app?: TestApp } = {}) {
    const target = options.app ?? testApp;
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: user.id });
    const { tokens } = await connect(target.app, user, {
      projectIds: [project.id],
      ...(options.scopes ? { scopes: options.scopes } : {}),
    });
    const client = await mcpClient(target.app, tokens.access_token);
    clients.push(client);
    return { user, project, client };
  }

  it('the main loop: a broken change is refused with its problems, the fix saves, history and undo work', async () => {
    const { user, project, client } = await setup();
    const home = await homePage(client, project.id);
    const homeSha = await shaOf(client, project.id, home);
    const homeText = await readText(client, project.id, home);
    const withFaq = homeText
      .replace(/^/, "import Faq from '../sections/Faq';\n")
      .replace(/(return \(?\s*<>)/, '$1\n      <Faq />');
    const broken = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Added an FAQ',
      changes: [
        {
          kind: 'write',
          path: 'src/sections/Faq.tsx',
          content: SECTION('{notDefined}'),
          expectedSha: null,
        },
        { kind: 'write', path: home, content: withFaq, expectedSha: homeSha },
      ],
    });
    expect(code(broken)).toBe('BUILD_FAILED');
    const diagnostics = (broken.body.error as { diagnostics: { file: string; message: string }[] })
      .diagnostics;
    expect(
      diagnostics.some(
        (d) => d.file?.endsWith('src/sections/Faq.tsx') && /notDefined/.test(d.message),
      ),
    ).toBe(true);
    expect(await shaOf(client, project.id, 'src/sections/Faq.tsx')).toBeNull();
    const check = await callTool(client, 'get_project', { projectId: project.id });
    expect(check.isError).toBe(false);

    const fixed = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Added an FAQ',
      changes: [
        {
          kind: 'write',
          path: 'src/sections/Faq.tsx',
          content: SECTION('Questions'),
          expectedSha: null,
        },
        { kind: 'write', path: home, content: withFaq, expectedSha: homeSha },
      ],
    });
    expect(fixed.isError).toBe(false);
    expect(fixed.body.shas).toHaveProperty(['src/sections/Faq.tsx']);

    const owner = authedAgent(testApp.app, user);
    const versions = await owner.get(`/api/v1/projects/${project.id}/code/versions`);
    expect(versions.body.items[0]).toMatchObject({
      source: 'EXTERNAL',
      externalClient: 'Test Client',
      summary: 'Added an FAQ',
    });
    // Our own (owner and agent) versions don't carry the field at all.
    expect(versions.body.items.slice(1).every((item: object) => !('externalClient' in item))).toBe(
      true,
    );
    const undone = await owner.post(
      `/api/v1/projects/${project.id}/code/versions/${String(fixed.body.versionId)}/revert`,
    );
    expect(undone.status).toBeLessThan(300);
    expect(await shaOf(client, project.id, 'src/sections/Faq.tsx')).toBeNull();
  });

  it('edits by exact text, and refuses a stale sha or a file that already exists', async () => {
    const { project, client } = await setup();
    const sha = await shaOf(client, project.id, 'src/styles.css');
    const edited = await callTool(client, 'edit_file', {
      projectId: project.id,
      path: 'src/styles.css',
      oldText: await readText(client, project.id, 'src/styles.css'),
      newText: '/* mcp */\n',
      expectedSha: sha,
    });
    expect(edited.isError).toBe(false);
    const stale = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/styles.css',
      content: '/* again */\n',
      expectedSha: sha,
    });
    expect(code(stale)).toBe('CONFLICT');
    const exists = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/styles.css',
      content: '/* again */\n',
      expectedSha: null,
    });
    expect(code(exists)).toBe('CONFLICT');
  });

  it('refuses managed files, server code, traversal and the files the site needs', async () => {
    const { project, client } = await setup();
    const site = await shaOf(client, project.id, 'site.json');
    const cases: [Record<string, unknown>, string][] = [
      [
        {
          path: 'package.json',
          content: '{}',
          expectedSha: await shaOf(client, project.id, 'package.json'),
        },
        'EDIT_FAILED',
      ],
      [{ path: 'server.ts', content: 'export {}', expectedSha: null }, 'EDIT_FAILED'],
      [{ path: '../escape.ts', content: 'x', expectedSha: null }, 'BAD_INPUT'],
      [{ path: '.env', content: 'KEY=1', expectedSha: null }, 'BAD_INPUT'],
    ];
    for (const [args, expected] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- a few cases in order
      const answer = await callTool(client, 'write_file', { projectId: project.id, ...args });
      expect([args.path, code(answer)]).toEqual([args.path, expected]);
    }
    const removed = await callTool(client, 'delete_file', {
      projectId: project.id,
      path: 'site.json',
      expectedSha: site,
    });
    expect(code(removed)).toBe('EDIT_FAILED');
  });

  it("leaves app/data.json to the platform: outside apps can't switch sample and real data (MC11.11)", async () => {
    const { user, project, client } = await setup();
    const sample = '{"version":1,"mode":"sample"}\n';
    const refusedWrite = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'app/data.json',
      content: sample,
      expectedSha: null,
    });
    expect(code(refusedWrite)).toBe('EDIT_FAILED');
    expect((refusedWrite.body.error as { message: string }).message).toContain('app/data.json');
    const refusedBatch = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Live data',
      changes: [
        { kind: 'write', path: 'app/data.json', content: sample, expectedSha: null },
        { kind: 'write', path: 'src/notes.md', content: 'hi', expectedSha: null },
      ],
    });
    expect(code(refusedBatch)).toBe('EDIT_FAILED');
    expect(await shaOf(client, project.id, 'src/notes.md')).toBeNull();
    // The owner's own Code view save still can.
    const owner = authedAgent(testApp.app, user);
    const saved = await owner
      .put(`/api/v1/projects/${project.id}/code/files`)
      .send({ files: [{ path: 'app/data.json', content: sample }], baseVersionId: null });
    expect(saved.status).toBe(200);
    expect(saved.body.ok).toBe(true);
    const listed = await callTool(client, 'list_files', { projectId: project.id });
    const file = (listed.body.files as { path: string; readOnly: boolean }[]).find(
      (f) => f.path === 'app/data.json',
    );
    expect(file?.readOnly).toBe(true);
    const refusedEdit = await callTool(client, 'edit_file', {
      projectId: project.id,
      path: 'app/data.json',
      oldText: 'sample',
      newText: 'live',
      expectedSha: await shaOf(client, project.id, 'app/data.json'),
    });
    expect(code(refusedEdit)).toBe('EDIT_FAILED');
  });

  it('delete_file takes a section off its pages in one save; apply_changes cannot delete (MC11.2, MC11.3)', async () => {
    const { project, client } = await setup();
    await withSections(project.id);
    const home = await homePage(client, project.id);
    const used = /import (\w+) from '\.\.\/sections\/(\w+)'/.exec(
      await readText(client, project.id, home),
    );
    expect(used).not.toBeNull();
    const section = `src/sections/${used![2]}.tsx`;
    const refused = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Remove a section',
      changes: [
        { kind: 'delete', path: section, expectedSha: await shaOf(client, project.id, section) },
      ],
    });
    expect(refused.isError).toBe(true);
    expect(await shaOf(client, project.id, section)).not.toBeNull();
    const deleted = await callTool(client, 'delete_file', {
      projectId: project.id,
      path: section,
      expectedSha: await shaOf(client, project.id, section),
      summary: 'Removed a section',
    });
    expect(deleted.isError).toBe(false);
    expect(await shaOf(client, project.id, section)).toBeNull();
    expect(await readText(client, project.id, home)).not.toContain(`<${used![1]}`);
    expect((deleted.body.paths as string[]).toSorted()).toEqual([home, section].toSorted());
  });

  it('every save returns the check warnings and a preview link, without calling a model (MC11.2)', async () => {
    const { project, client } = await setup();
    await withSections(project.id);
    const calls = testApp.models.chatCalls;
    const clean = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/notes.md',
      content: 'Notes for the owner.',
      expectedSha: null,
    });
    expect(clean.isError).toBe(false);
    expect(clean.body.warnings).toEqual([]);
    expect(new URL(clean.body.previewUrl as string).hostname).toMatch(/preview/);
    const home = await homePage(client, project.id);
    const firstImport = /^import .*$/m.exec(await readText(client, project.id, home))![0];
    const made = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Added a phone section',
      changes: [
        {
          kind: 'write',
          path: 'src/sections/Call.tsx',
          content:
            'export default function Call() {\n  return (\n    <section data-section-id="call">\n      <p>Call us at 555-0100</p>\n    </section>\n  );\n}\n',
          expectedSha: null,
        },
        {
          kind: 'edit',
          path: home,
          oldText: firstImport,
          newText: `import Call from '../sections/Call';\n${firstImport}`,
          expectedSha: await shaOf(client, project.id, home),
        },
      ],
    });
    expect(made.isError).toBe(false);
    expect((made.body.warnings as string[]).join('\n')).toMatch(/555-0100|isn't used on any page/);
    expect(testApp.models.chatCalls).toBe(calls);
  });

  it('undo reverses the latest change by default, says what it undid, and refuses what it must (MC11.5)', async () => {
    const { user, project, client } = await setup();
    const wrote = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/notes.md',
      content: 'First notes.',
      expectedSha: null,
      summary: 'Added notes',
    });
    expect(wrote.isError).toBe(false);
    const undone = await callTool(client, 'undo', { projectId: project.id });
    expect(undone.isError).toBe(false);
    expect(undone.body.reverted).toMatchObject({
      versionId: wrote.body.versionId,
      summary: 'Added notes',
      by: 'Test Client',
      files: ['src/notes.md'],
      undone: true,
    });
    expect(await shaOf(client, project.id, 'src/notes.md')).toBeNull();
    const versions = await authedAgent(testApp.app, user).get(
      `/api/v1/projects/${project.id}/code/versions`,
    );
    expect(versions.body.items[0]).toMatchObject({
      source: 'REVERT',
      summary: 'Undid: Added notes',
    });
    // Again: already undone.
    const twice = await callTool(client, 'undo', {
      projectId: project.id,
      versionId: wrote.body.versionId,
    });
    expect(code(twice)).toBe('NOTHING_CHANGED');
    // A later change to the same file: undo can't reverse the earlier one cleanly.
    const first = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/notes.md',
      content: 'One.',
      expectedSha: null,
    });
    await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/notes.md',
      content: 'Two.',
      expectedSha: await shaOf(client, project.id, 'src/notes.md'),
    });
    const conflict = await callTool(client, 'undo', {
      projectId: project.id,
      versionId: first.body.versionId,
    });
    expect(code(conflict)).toBe('CONFLICT');
    // The owner's own change: undoable, and named as the owner's.
    const owner = authedAgent(testApp.app, user);
    await owner
      .put(`/api/v1/projects/${project.id}/code/files`)
      .send({ files: [{ path: 'src/owner.md', content: 'Mine.' }], baseVersionId: null });
    const ownerUndo = await callTool(client, 'undo', { projectId: project.id });
    expect(ownerUndo.body.reverted).toMatchObject({ by: 'owner', files: ['src/owner.md'] });
    // Locked files stay locked, through undo too.
    const locked = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/locked.md',
      content: 'x',
      expectedSha: null,
    });
    await dataSource
      .getRepository(ProjectEntity)
      .update(project.id, { codeLockedPaths: ['src/locked.md'] });
    const refused = await callTool(client, 'undo', {
      projectId: project.id,
      versionId: locked.body.versionId,
    });
    expect(code(refused)).toBe('EDIT_FAILED');
    expect((refused.body.error as { message: string }).message).toContain('locked');
  });

  it("undo can't reach another project's change, or run while the builder works", async () => {
    const { user, project, client } = await setup();
    const otherProject = await projectFactory(dataSource)({ userId: user.id });
    const ownerSave = await authedAgent(testApp.app, user)
      .put(`/api/v1/projects/${otherProject.id}/code/files`)
      .send({ files: [{ path: 'src/a.md', content: 'a' }], baseVersionId: null });
    const foreign = await callTool(client, 'undo', {
      projectId: project.id,
      versionId: ownerSave.body.versionId,
    });
    expect(code(foreign)).toBe('NOT_FOUND');
    const theirs = await callTool(client, 'undo', { projectId: otherProject.id });
    expect(code(theirs)).toBe('NOT_FOUND');
    await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/n.md',
      content: 'n',
      expectedSha: null,
    });
    const session = await dataSource
      .getRepository(AgentSessionEntity)
      .save(
        dataSource
          .getRepository(AgentSessionEntity)
          .create({ projectId: project.id, userId: user.id }),
      );
    await dataSource.getRepository(AgentRunEntity).save(
      dataSource.getRepository(AgentRunEntity).create({
        id: uuidv7(),
        sessionId: session.id,
        projectId: project.id,
        userId: user.id,
        triggerMessageId: 'msg',
        status: 'RUNNING',
        promptVersion: 'test',
        heartbeatAt: new Date(),
        startedAt: new Date(),
      }),
    );
    expect(code(await callTool(client, 'undo', { projectId: project.id }))).toBe('PROJECT_BUSY');
  });

  it("keeps the owner's locked files (MC0.4)", async () => {
    const { project, client } = await setup();
    await dataSource
      .getRepository(ProjectEntity)
      .update(project.id, { codeLockedPaths: ['src/styles.css'] });
    const answer = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/styles.css',
      content: '/* changed */\n',
      expectedSha: await shaOf(client, project.id, 'src/styles.css'),
    });
    expect(code(answer)).toBe('EDIT_FAILED');
    expect((answer.body.error as { message: string }).message).toContain('locked');
  });

  it('writes on Free through its AI while the Code view stays paid (MF8.1), and read-only connections cannot write', async () => {
    // With billing on, an account without an active plan: the Code view's own check (`currentPlan` null).
    const previous = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    const noPlanApp = await createTestApp({
      overrides: [
        [
          EntitlementService,
          {
            currentPlan: () => Promise.resolve(null),
            canPublish: () => Promise.resolve({ allowed: false }),
          },
        ],
      ],
    });
    process.env.MCP_SERVER_ENABLED = previous;
    const free = await setup({ app: noPlanApp });
    // MF0.2: Free builds through its own AI (no AI credits are used).
    const written = await callTool(free.client, 'write_file', {
      projectId: free.project.id,
      path: 'src/notes.md',
      content: 'hi',
      expectedSha: null,
    });
    expect(written.isError).toBe(false);
    const project = await callTool(free.client, 'get_project', { projectId: free.project.id });
    expect(project.body.limits).toMatchObject({ canWrite: true, canPublish: false });
    // MF0.10: the Code view (editing by hand) is still a paid feature.
    const tree = await authedAgent(noPlanApp.app, free.user)
      .get(`/api/v1/projects/${free.project.id}/code`)
      .expect(200);
    expect(tree.body.canEdit).toBe(false);
    await free.client.close();
    await noPlanApp.close();
    const readOnly = await setup({ scopes: ['projects:read'] });
    const answer = await readOnly.client
      .callTool({
        name: 'write_file',
        arguments: {
          projectId: readOnly.project.id,
          path: 'a.md',
          content: 'x',
          expectedSha: null,
        },
      })
      .then((result) => ({ refused: (result as { isError?: boolean }).isError === true }))
      .catch(() => ({ refused: true }));
    expect(answer.refused).toBe(true);
  });

  it('one writer at a time: refused while our builder runs, and while another app holds the project', async () => {
    const { user, project, client } = await setup();
    const session = await dataSource
      .getRepository(AgentSessionEntity)
      .save(
        dataSource
          .getRepository(AgentSessionEntity)
          .create({ projectId: project.id, userId: user.id }),
      );
    const run = await dataSource.getRepository(AgentRunEntity).save(
      dataSource.getRepository(AgentRunEntity).create({
        id: uuidv7(),
        sessionId: session.id,
        projectId: project.id,
        userId: user.id,
        triggerMessageId: 'msg',
        status: 'RUNNING',
        promptVersion: 'test',
        heartbeatAt: new Date(),
        startedAt: new Date(),
      }),
    );
    const write = () =>
      callTool(client, 'write_file', {
        projectId: project.id,
        path: 'src/notes.md',
        content: 'hi',
        expectedSha: null,
      });
    expect(code(await write())).toBe('PROJECT_BUSY');
    await dataSource
      .getRepository(AgentRunEntity)
      .update(run.id, { status: 'COMPLETED', finishedAt: new Date() });
    expect((await write()).isError).toBe(false);

    // A second connection on the same project waits for the first one's lease.
    const { tokens } = await connect(testApp.app, user, { projectIds: [project.id] });
    const second = await mcpClient(testApp.app, tokens.access_token);
    clients.push(second);
    const blocked = await callTool(second, 'write_file', {
      projectId: project.id,
      path: 'src/other.md',
      content: 'x',
      expectedSha: null,
    });
    expect(code(blocked)).toBe('PROJECT_BUSY');
    expect((blocked.body.error as { message: string }).message).toContain('Test Client');
    expect(
      await dataSource
        .getRepository(CodeVersionEntity)
        .countBy({ projectId: project.id, source: 'EXTERNAL' }),
    ).toBe(1);
  });

  it("can't write to another account's project", async () => {
    const { client } = await setup();
    const stranger = await userFactory(dataSource)();
    const theirs = await projectFactory(dataSource)({ userId: stranger.id });
    const answer = await callTool(client, 'write_file', {
      projectId: theirs.id,
      path: 'src/notes.md',
      content: 'x',
      expectedSha: null,
    });
    expect(code(answer)).toBe('NOT_FOUND');
  });

  it("the owner takes over: our chat waits for them, Take over ends the outside app's turn (MC0.3)", async () => {
    const { user, project, client } = await setup();
    const owner = authedAgent(testApp.app, user);
    const wrote = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/notes.md',
      content: 'hi',
      expectedSha: null,
      summary: 'Added notes',
    });
    expect(wrote.isError).toBe(false);
    const activity = await owner.get(`/api/v1/mcp-connections/projects/${project.id}/activity`);
    expect(activity.body).toMatchObject({
      editing: { clientName: 'Test Client' },
      lastChange: { clientName: 'Test Client', summary: 'Added notes' },
    });
    const session = await owner.post(`/api/v1/projects/${project.id}/sessions`).send({});
    const message = () =>
      owner
        .post(`/api/v1/projects/${project.id}/sessions/${String(session.body.id)}/messages`)
        .send({
          message: {
            id: uuidv7(),
            text: 'Make the hero blue',
            sectionRefs: [],
            attachmentAssetIds: [],
            optionId: null,
          },
          idempotencyKey: uuidv7(),
          clientTimezone: 'UTC',
        });
    const blocked = await message();
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({
      code: 'MCP_EDITING',
      details: { clientName: 'Test Client' },
    });
    // The owner's own Code view save is never blocked by the lease.
    const notesSha = await shaOf(client, project.id, 'src/notes.md');
    expect(notesSha).not.toBeNull();
    expect(
      (await owner.post(`/api/v1/mcp-connections/projects/${project.id}/take-over`)).status,
    ).toBe(204);
    const after = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/notes.md',
      content: 'again',
      expectedSha: notesSha,
    });
    expect(code(after)).toBe('PROJECT_BUSY');
    expect((after.body.error as { message: string }).message).toContain('took over');
    expect((await message()).status).toBe(202);
  });

  it("can't see or take over another account's project", async () => {
    const { project } = await setup();
    const stranger = await userFactory(dataSource)({ features: ['mcp'] });
    const agent = authedAgent(testApp.app, stranger);
    expect(
      (await agent.get(`/api/v1/mcp-connections/projects/${project.id}/activity`)).status,
    ).toBe(404);
    expect(
      (await agent.post(`/api/v1/mcp-connections/projects/${project.id}/take-over`)).status,
    ).toBe(404);
  });
});
