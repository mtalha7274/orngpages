import type { Client } from '@modelcontextprotocol/client';
import { getQueueToken } from '@nestjs/bullmq';
import type { LogCard, LogPageDto } from '@repo/shared/mcp';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ENTITIES,
  McpGrantProjectEntity,
  ProjectEntity,
  ProjectLogEntryEntity,
  type UserEntity,
} from '../../src/database/entities';
import { EventBus } from '../../src/events/event-bus.service';
import { QUEUE_NAMES } from '../../src/queue/queue-names';
import { FINISH_REMINDER, ProjectLogService } from '../../src/project-log/project-log.service';
import { SiteSecretsService } from '../../src/secrets/site-secrets.service';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const NOTE = {
  goal: 'A site for Pool Pros, a pool cleaner in Austin',
  done: 'Home and Contact pages',
  decisions: 'Blue and white, friendly tone',
  openRequests: 'A gallery of finished pools',
  nextSteps: 'Add the gallery page',
  avoid: 'Stock photos of people',
};

/**
 * MCP-FIRST-PLAN MF4: the project's shared log. The owner writes to their AI; every tool result tells the AI; it
 * reads, answers and leaves a handoff note another app continues from. What its tools do shows as activity.
 */
/** How long the newest app at work stays shown as working after its last call. */
const span = (working: LogPageDto['working']) =>
  Date.parse(working![0]!.until!) - Date.parse(working![0]!.lastAt);

/** A card picture as stored on an entry (MF11.7). */
const picture = (versionId: string) => ({ url: `u/${versionId}`, path: '/', versionId, at: '' });

describe('the shared log (MCP-FIRST-PLAN MF4)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const clients: Client[] = [];

  beforeAll(async () => {
    testApp = await createTestApp({ env: { MCP_SERVER_ENABLED: 'true' } });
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

  async function app(user: UserEntity, projectId: string) {
    const { tokens } = await connect(testApp.app, user, { projectIds: [projectId] });
    const client = await mcpClient(testApp.app, tokens.access_token);
    clients.push(client);
    return client;
  }

  async function setup() {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: user.id, name: 'Pool Pros' });
    const client = await app(user, project.id);
    const http = authedAgent(testApp.app, user);
    const page = async () =>
      (await http.get(`/api/v1/projects/${project.id}/log`).expect(200)).body as LogPageDto;
    return { user, project, client, http, page };
  }

  it("the app's next result says the owner wrote, without their words; read_messages has them and marks them read (MF4.14)", async () => {
    const { user, project, client, http, page } = await setup();
    const bus = testApp.app.get(EventBus);
    const before = (await bus.replay(user.id, '0-0')).length;
    await http
      .post(`/api/v1/projects/${project.id}/log/messages`)
      .send({ text: 'Make the header blue' })
      .expect(201);
    // The owner's other screens hear it.
    const events = (await bus.replay(user.id, '0-0')).slice(before).map((entry) => entry.event);
    expect(events).toContainEqual({
      type: 'project.changed',
      projectId: project.id,
      parts: ['log'],
    });

    const listed = await callTool(client, 'list_projects');
    expect((listed.body.projects as { unreadMessages: number }[])[0]?.unreadMessages).toBe(1);
    // OpenAI's review (2026-12-10, 6.4): an unrelated result says only that the owner wrote, never what.
    const any = await callTool(client, 'get_project', { projectId: project.id });
    expect(any.hint.owner).toMatchObject({ unread: 1 });
    expect(JSON.stringify(any.hint)).not.toContain('header');
    // Nothing but a read of the messages marks them read.
    await callTool(client, 'list_files', { projectId: project.id });
    expect((await page()).entries[0]?.readBy).toBeNull();
    const read = await callTool(client, 'read_messages', { projectId: project.id });
    expect(read.body.messages).toMatchObject([{ kind: 'message', text: 'Make the header blue' }]);
    expect(
      (await callTool(client, 'get_project', { projectId: project.id })).hint.owner,
    ).toBeUndefined();

    await callTool(client, 'post_message', {
      projectId: project.id,
      text: 'Done: the header is blue.',
    });
    const { entries, connections } = await page();
    expect(connections).toHaveLength(1);
    expect(entries.map((entry) => [entry.author, entry.kind, entry.text, entry.readBy])).toEqual([
      ['OWNER', 'MESSAGE', 'Make the header blue', connections[0]!.clientName],
      ['APP', 'MESSAGE', 'Done: the header is blue.', null],
    ]);
  });

  it('changes show as one activity line per run of work, with the change to undo and the files read', async () => {
    const { project, client, page } = await setup();
    const files = await callTool(client, 'list_files', { projectId: project.id });
    const layout = (files.body.files as { path: string; kind: string }[]).find(
      (f) => f.kind === 'page',
    )!;
    const read = await callTool(client, 'read_files', {
      projectId: project.id,
      paths: [layout.path],
    });
    const page0 = (read.body.files as { path: string; content: string; sha: string }[])[0]!;
    const path = 'src/components/Note.tsx';
    const saved = await callTool(client, 'write_file', {
      projectId: project.id,
      path,
      content: 'export default function Note() {\n  return <p>Hi</p>;\n}\n',
      expectedSha: null,
    });
    expect(saved.isError).toBe(false);
    await callTool(client, 'run_check', { projectId: project.id });
    const activity = (await page()).entries.filter((entry) => entry.kind === 'ACTIVITY');
    expect(activity).toHaveLength(1);
    expect(activity[0]!.text).toBe('Read 1 file · Changed 1 file · Checked');
    expect((activity[0]!.data.steps as { versionId?: string }[])[0]?.versionId).toBe(
      saved.body.versionId,
    );

    // MF11.6: each save says what it touched: a file no page uses is shared; a page's own file is that page.
    await callTool(client, 'write_file', {
      projectId: project.id,
      path: page0.path,
      content: `${page0.content}\n// tidied\n`,
      expectedSha: page0.sha,
    });
    const steps = (await page()).entries.find((entry) => entry.kind === 'ACTIVITY')!.data.steps as {
      changes?: unknown;
    }[];
    expect(steps.map((step) => step.changes)).toEqual([
      { other: 1 },
      undefined,
      { pages: [expect.objectContaining({ path: expect.any(String) as string })] },
    ]);
  });

  it("the owner sees the app working; it is never asked to post the owner's words (OpenAI's review, 2026-12-10)", async () => {
    const { project, client, page } = await setup();
    expect((await page()).working).toEqual([]);
    await callTool(client, 'get_project', { projectId: project.id });
    const reading = (await page()).working![0];
    expect(reading).toMatchObject({ doing: 'Reading the site' });
    expect(reading!.clientName).toBe((await page()).connections[0]!.clientName);

    const write = (text: string) =>
      callTool(client, 'write_file', {
        projectId: project.id,
        path: `src/components/${text}.tsx`,
        content: `export default function ${text}() {\n  return <p>${text}</p>;\n}\n`,
        expectedSha: null,
      });
    // Asked in its own chat: the change shows as work, and no reminder asks for the owner's words.
    const changed = await write('Hi');
    expect(changed.isError).toBe(false);
    expect(JSON.stringify(changed.hint ?? {})).not.toMatch(/their words|"request"/);
    const changing = (await page()).working![0];
    expect(changing).toMatchObject({ doing: 'Changing the site', since: reading!.since });

    // The old "request" kind is refused: the app posts only its own updates.
    const request = await callTool(client, 'post_message', {
      projectId: project.id,
      kind: 'request',
      text: 'Say hello on the note',
    });
    expect(request).toMatchObject({ isError: true });

    await callTool(client, 'post_message', { projectId: project.id, text: 'The note says Hi.' });
    const done = await page();
    expect(done.working).toEqual([]);
    expect(
      done.entries
        .filter((entry) => entry.author === 'APP' && entry.kind !== 'ACTIVITY')
        .map((entry) => [entry.kind, entry.text]),
    ).toEqual([['MESSAGE', 'The note says Hi.']]);
  });

  it('every app at work shows, the most recent first; a reply ends only its own (MF4.14)', async () => {
    const { user, project, client, page } = await setup();
    const write = (by: typeof client, name: string) =>
      callTool(by, 'write_file', {
        projectId: project.id,
        path: `src/components/${name}.tsx`,
        content: `export default function ${name}() {\n  return <p>${name}</p>;\n}\n`,
        expectedSha: null,
      });
    await write(client, 'One');
    const second = await app(user, project.id);
    await write(second, 'Two');
    const both = (await page()).working!;
    expect(both).toHaveLength(2);
    expect(Date.parse(both[0]!.until!) - Date.parse(both[0]!.lastAt)).toBe(5 * 60_000);
    expect(Date.parse(both[0]!.lastAt)).toBeGreaterThanOrEqual(Date.parse(both[1]!.lastAt));
    await callTool(client, 'post_message', { projectId: project.id, text: 'Added One.' });
    expect((await page()).working).toHaveLength(1);
  });

  it('a fix and check after its reply end a minute after the last call; a check with unreported changes asks for a reply (MF4.15)', async () => {
    const { project, client, http, page } = await setup();
    const write = (name: string) =>
      callTool(client, 'write_file', {
        projectId: project.id,
        path: `src/components/${name}.tsx`,
        content: `export default function ${name}() {\n  return <p>${name}</p>;\n}\n`,
        expectedSha: null,
      });
    await write('First');
    expect(span((await page()).working)).toBe(5 * 60_000);
    await callTool(client, 'post_message', { projectId: project.id, text: 'Added First.' });
    expect((await page()).working).toEqual([]);

    // Codex, 2026-12-06: it replied, then fixed one more thing and checked, without replying again.
    await write('Second');
    const check = await callTool(client, 'run_check', { projectId: project.id });
    expect(check.hint.reminder).toContain(FINISH_REMINDER);
    expect(span((await page()).working)).toBe(60_000);

    // The owner's next message is new work again.
    await http
      .post(`/api/v1/projects/${project.id}/log/messages`)
      .send({ text: 'Now add a third' })
      .expect(201);
    await callTool(client, 'read_messages', { projectId: project.id });
    await write('Third');
    expect(span((await page()).working)).toBe(5 * 60_000);
  });

  it('a stretch of saves asks for one picture, at once after a reply; a project keeps the newest 50 (MF11.7)', async () => {
    const { user, project, client } = await setup();
    const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.mcp));
    const pictureJobs = async () =>
      (await queue.getJobs(['delayed', 'waiting'])).filter(
        (job) =>
          job.name === 'change-picture' &&
          (job.data as { projectId: string }).projectId === project.id,
      );
    for (const name of ['One', 'Two']) {
      // oxlint-disable-next-line no-await-in-loop -- in order: the second save pushes the first's job back
      await callTool(client, 'write_file', {
        projectId: project.id,
        path: `src/components/${name}.tsx`,
        content: `export default function ${name}() {\n  return <p>${name}</p>;\n}\n`,
        expectedSha: null,
      });
    }
    const waiting = await pictureJobs();
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.opts.delay).toBe(60_000);
    await callTool(client, 'post_message', { projectId: project.id, text: 'Added two parts.' });
    const now = await pictureJobs();
    expect(now).toHaveLength(1);
    expect(now[0]!.opts.delay).toBe(2_000);
    await queue.drain(true);

    const log = testApp.app.get(ProjectLogService);
    const ids = Array.from({ length: 51 }, () => uuidv7());
    await dataSource.getRepository(ProjectLogEntryEntity).insert(
      ids.map((id, index) => ({
        id,
        projectId: project.id,
        author: 'APP' as const,
        kind: 'ACTIVITY' as const,
        clientName: 'Claude',
        text: 'Changed 1 file',
        data: index < 50 ? { steps: [], picture: picture(`v${index}`) } : { steps: [] },
      })),
    );
    const dropped = await log.setPicture(
      { id: project.id, userId: user.id },
      ids[50]!,
      picture('v50'),
    );
    expect(dropped.map((old) => old.versionId)).toEqual(['v0']);
    const oldest = await dataSource
      .getRepository(ProjectLogEntryEntity)
      .findOneByOrFail({ id: ids[0]! });
    expect(oldest.data).toEqual({ steps: [] });
  });

  it("a card's Undo reverts its saves newest first, stops at a conflict, and the log says which are undone (MF11.8)", async () => {
    const { project, client, http, page } = await setup();
    const write = async (name: string, text: string, sha: string | null) =>
      (
        await callTool(client, 'write_file', {
          projectId: project.id,
          path: `src/components/${name}.tsx`,
          content: `export default function ${name}() {\n  return <p>${text}</p>;\n}\n`,
          expectedSha: sha,
        })
      ).body as { versionId: string; shas: Record<string, string> };
    const one = await write('One', 'One', null);
    const two = await write('Two', 'Two', null);
    const undo = (versionIds: string[]) =>
      http
        .post(`/api/v1/projects/${project.id}/code/versions/revert-many`)
        .send({ versionIds })
        .expect(200);
    expect((await undo([one.versionId, two.versionId])).body).toMatchObject({
      undone: [two.versionId, one.versionId],
      stopped: null,
    });
    expect((await page()).undone?.toSorted()).toEqual([one.versionId, two.versionId].toSorted());
    // Redo puts them back, oldest first, and the card is no longer undone.
    const redone = await http
      .post(`/api/v1/projects/${project.id}/code/versions/redo-many`)
      .send({ versionIds: [one.versionId, two.versionId] })
      .expect(200);
    expect(redone.body).toMatchObject({ redone: [one.versionId, two.versionId], stopped: null });
    expect((await page()).undone).toEqual([]);

    // A later save to the same file gets in the way.
    const three = await write('Three', 'Three', null);
    await write('Three', 'Three again', three.shas['src/components/Three.tsx']!);
    const stopped = (await undo([three.versionId])).body as { stopped: { code: string } | null };
    expect(stopped.stopped).toMatchObject({ code: 'CONFLICT' });
    await http
      .post(`/api/v1/projects/${project.id}/code/versions/revert-many`)
      .send({ versionIds: ['019a1b2c-3d4e-7f80-9123-456789abcdef'] })
      .expect(404);
  });

  it('a long log asks for a note; another app carries on from it', async () => {
    const { user, project, client } = await setup();
    await dataSource.getRepository(ProjectLogEntryEntity).insert(
      Array.from({ length: 6 }, (_, index) => ({
        id: uuidv7(),
        projectId: project.id,
        author: 'APP' as const,
        kind: 'PROGRESS' as const,
        clientName: 'Claude',
        text: `${index} ${'x'.repeat(7_990)}`,
        data: {},
      })),
    );
    const due = await callTool(client, 'get_project', { projectId: project.id });
    expect(due.hint.compactionDue).toBe(true);
    expect(due.hint.reminder).toContain('write_handoff_note');
    const handoff = await callTool(client, 'get_handoff', { projectId: project.id });
    expect(handoff.body).toMatchObject({ compactionDue: true, note: null });
    expect(handoff.body.omitted).toBeGreaterThan(0);

    const noted = await callTool(client, 'write_handoff_note', { projectId: project.id, ...NOTE });
    expect(noted.isError).toBe(false);
    expect(
      (await callTool(client, 'get_project', { projectId: project.id })).hint.compactionDue,
    ).toBeUndefined();

    // The owner writes, then switches apps: the second one starts from the note and the message.
    await authedAgent(testApp.app, user)
      .post(`/api/v1/projects/${project.id}/log/messages`)
      .send({ text: 'Also add prices' })
      .expect(201);
    const second = await app(user, project.id);
    const next = await callTool(second, 'get_handoff', { projectId: project.id });
    expect(next.body).toMatchObject({ compactionDue: false, omitted: 0 });
    expect((next.body.note as { text: string }).text).toContain(
      '**Open requests**\nA gallery of finished pools',
    );
    expect(next.body.ownerMessages).toMatchObject([{ text: 'Also add prices' }]);
    expect((next.body.project as { name: string }).name).toBe('Pool Pros');
  });

  it('a question card: the owner answers in the log, details are saved, the answer reaches the app', async () => {
    const { project, client, http, page } = await setup();
    const asked = await callTool(client, 'ask_owner', {
      projectId: project.id,
      form: {
        title: 'Your contact details',
        fields: [
          { key: 'phone', label: 'Phone', type: 'phone' },
          { key: 'poolCount', label: 'Pools cleaned a week', type: 'number' },
        ],
      },
    });
    expect(asked.isError).toBe(false);
    const cardId = asked.body.cardId as string;
    expect((await page()).entries.at(-1)).toMatchObject({
      kind: 'CARD',
      data: { card: 'details', answer: null },
    });

    await http
      .post(`/api/v1/projects/${project.id}/log/cards/${cardId}/details`)
      .send({ answers: ['+1 512 834 2671', '40'] })
      .expect(200);
    // Answered once only.
    await http
      .post(`/api/v1/projects/${project.id}/log/cards/${cardId}/details`)
      .send({ skip: true })
      .expect(404);
    const row = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    expect(row.siteSettings.phone).toBe('+1 512 834 2671');
    expect(
      (await callTool(client, 'get_project', { projectId: project.id })).hint.owner,
    ).toMatchObject({ unread: 1 });
    const read = (await callTool(client, 'read_messages', { projectId: project.id })).body as {
      messages: { text: string }[];
    };
    expect(read.messages).toMatchObject([
      { kind: 'answer', data: { cardId, answer: { saved: ['phone'] } } },
    ]);
    expect(read.messages[0]!.text).toContain('Pools cleaned a week: 40');
  });

  it('at most 5 open questions at once', async () => {
    const { project, client } = await setup();
    const form = { title: 'Hours', fields: [{ key: 'hours', label: 'Hours', type: 'hours' }] };
    for (let index = 0; index < 5; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- in order, to count
      expect((await callTool(client, 'ask_owner', { projectId: project.id, form })).isError).toBe(
        false,
      );
    }
    const sixth = await callTool(client, 'ask_owner', { projectId: project.id, form });
    expect(sixth).toMatchObject({ isError: true, body: { error: { code: 'RATE_LIMITED' } } });
  });

  it('a secret card from before the review still saves to encrypted storage; the app only learns its name', async () => {
    const { user, project, client, http } = await setup();
    // OpenAI's review (2026-12-10) took request_secret out; cards it left in logs still work.
    const cardId = uuidv7();
    const card: LogCard = {
      card: 'secret',
      name: 'MAILCHIMP_API_KEY',
      group: 'Mailchimp',
      description: 'To add people who sign up to your list.',
      answer: null,
    };
    await dataSource.getRepository(ProjectLogEntryEntity).save({
      id: cardId,
      projectId: project.id,
      author: 'APP',
      kind: 'CARD',
      clientName: 'Claude',
      text: 'Asked for MAILCHIMP_API_KEY',
      data: card,
    });
    // "Saved" before the value is: refused.
    await http
      .post(`/api/v1/projects/${project.id}/log/cards/${cardId}/secret`)
      .send({ answer: 'saved' })
      .expect(400);
    await testApp.app
      .get(SiteSecretsService)
      .set(project.id, 'MAILCHIMP_API_KEY', 'abc123-us21', user.id);
    await http
      .post(`/api/v1/projects/${project.id}/log/cards/${cardId}/secret`)
      .send({ answer: 'saved' })
      .expect(200);
    const read = await callTool(client, 'read_messages', { projectId: project.id });
    expect(JSON.stringify(read)).not.toContain('abc123');
    expect(read.body.messages).toMatchObject([{ kind: 'answer', text: 'Saved MAILCHIMP_API_KEY' }]);
  });

  it('get_project links the Secrets page once Secrets is on, and no tool takes a key', async () => {
    const { project, client } = await setup();
    const before = await callTool(client, 'get_project', { projectId: project.id });
    expect(before.body.secretsUrl).toBeUndefined();
    const enabled = await callTool(client, 'enable_capability', {
      projectId: project.id,
      capabilities: ['secrets'],
    });
    expect(enabled.body.secretsUrl).toMatch(new RegExp(`/projects/${project.id}/secrets$`));
    expect(JSON.stringify(enabled.body)).not.toContain('request_secret');
    const after = await callTool(client, 'get_project', { projectId: project.id });
    expect(after.body.secretsUrl).toBe(enabled.body.secretsUrl);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain('request_secret');
  });

  it('refuses text that looks like a key', async () => {
    const { project, client, page } = await setup();
    const posted = await callTool(client, 'post_message', {
      projectId: project.id,
      text: 'Your key is sk_live_51HxAbCdEfGhIjKlMnOpQr', // gitleaks:allow (a made-up test value)
    });
    expect(posted).toMatchObject({ isError: true, body: { error: { code: 'BAD_INPUT' } } });
    expect((await page()).entries).toEqual([]);
  });

  it('export_log pages through everything; the owner downloads it; the data export lists it', async () => {
    const { project, client, http } = await setup();
    await dataSource.getRepository(ProjectLogEntryEntity).insert(
      Array.from({ length: 150 }, (_, index) => ({
        id: uuidv7(),
        projectId: project.id,
        author: 'APP' as const,
        kind: 'PROGRESS' as const,
        clientName: 'Claude',
        text: `step ${index}`,
        data: {},
      })),
    );
    const first = await callTool(client, 'export_log', { projectId: project.id, format: 'json' });
    expect(first.body.entries).toHaveLength(100);
    const second = await callTool(client, 'export_log', {
      projectId: project.id,
      format: 'json',
      cursor: first.body.nextCursor,
    });
    expect((second.body.entries as { text: string }[]).at(-1)?.text).toBe('step 149');
    expect(second.body.nextCursor).toBeNull();
    const markdown = await callTool(client, 'export_log', { projectId: project.id });
    expect(markdown.body.markdown).toMatch(/^# Pool Pros: log/);

    const download = await http.get(`/api/v1/projects/${project.id}/log/download`).expect(200);
    expect(download.headers['content-type']).toContain('text/markdown');
    // MF11.9: the owner's download is the changes timeline, every progress note in it.
    expect(download.text).toMatch(/^# Pool Pros: changes\n/);
    expect(download.text).toContain('Note: step 149');
    const exported = await http.get(`/api/v1/projects/${project.id}/data-export`).expect(200);
    expect(exported.body.items).toContainEqual(
      expect.objectContaining({
        id: 'log',
        count: 150,
        downloads: [expect.objectContaining({ format: 'md' })],
      }),
    );
  });

  it("someone else's project: no log, no message", async () => {
    const { project } = await setup();
    const stranger = authedAgent(testApp.app, await userFactory(dataSource)({}));
    await stranger.get(`/api/v1/projects/${project.id}/log`).expect(404);
    const sent = await stranger
      .post(`/api/v1/projects/${project.id}/log/messages`)
      .send({ text: 'hi' });
    expect(sent.status).toBe(404);
  });

  it('a moved project keeps only its latest note, and the old connection loses it', async () => {
    const { project, client } = await setup();
    await callTool(client, 'post_message', { projectId: project.id, text: 'Old news' });
    await callTool(client, 'write_handoff_note', { projectId: project.id, ...NOTE });
    const recipient = await userFactory(dataSource)({ features: ['mcp'] });
    await dataSource.transaction(async (manager) => {
      await ProjectLogService.onTransferInTx(manager, project.id);
      await manager.update(ProjectEntity, project.id, { userId: recipient.id });
    });
    const left = await dataSource
      .getRepository(ProjectLogEntryEntity)
      .find({ where: { projectId: project.id } });
    expect(
      left.map((entry) => [entry.author, entry.kind, entry.clientName, entry.grantId]),
    ).toEqual([['SYSTEM', 'NOTE', 'Previous owner', null]]);
    expect(
      await dataSource
        .getRepository(McpGrantProjectEntity)
        .count({ where: { projectId: project.id } }),
    ).toBe(0);
    const refused = await callTool(client, 'get_handoff', { projectId: project.id });
    expect(refused).toMatchObject({ isError: true, body: { error: { code: 'NOT_FOUND' } } });
    // The new owner's AI starts from the note.
    const theirs = await app(recipient, project.id);
    const handoff = await callTool(theirs, 'get_handoff', { projectId: project.id });
    expect(handoff.body).toMatchObject({
      note: { by: 'Previous owner' },
    });
  });
});
