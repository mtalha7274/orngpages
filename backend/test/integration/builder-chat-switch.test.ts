import request from 'supertest';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdminFeaturesController } from '../../src/admin/admin-features.controller';
import {
  AdminActionEntity,
  AgentRunEntity,
  AgentSessionEntity,
  ENTITIES,
  ProjectEntity,
  type UserEntity,
} from '../../src/database/entities';
import { authedAgent, projectFactory, userFactory } from '../factories';
import { BuilderChatPolicy } from '../../src/platform/builder-chat.policy';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

async function newChat(http: ReturnType<typeof authedAgent>, projectId: string) {
  const created = await http.post(`/api/v1/projects/${projectId}/sessions`).send({}).expect(201);
  return (created.body as { id: string }).id;
}

const message = (text: string) => ({
  message: {
    id: uuidv7(),
    text,
    sectionRefs: [],
    attachmentAssetIds: [],
    optionId: null,
  },
  idempotencyKey: uuidv7(),
  clientTimezone: 'UTC',
});

/**
 * MCP-FIRST-PLAN MF1: the builder's AI chat behind a site-wide switch, with accounts that keep it. Off: every way into a
 * run answers `BUILDER_CHAT_OFF`, the MCP builder tools go, waiting runs are cancelled, new projects open in the
 * builder. On (where the setting says so; off by default since YOUR-AI-PLAN YA6.2): nothing changes.
 */
describe('the builder AI chat switch (MCP-FIRST-PLAN MF1)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let admin: AdminFeaturesController;

  beforeAll(async () => {
    testApp = await createTestApp({ env: { MCP_SERVER_ENABLED: 'true' } });
    admin = testApp.app.get(AdminFeaturesController);
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    // Back on, as every other test file expects.
    await admin.setEveryone(
      'builderChat',
      { enabled: true, reason: 'test reset' },
      {} as never,
      null,
    );
    await dataSource.query(`DELETE FROM platform_settings`);
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const switchOff = () =>
    admin.setEveryone(
      'builderChat',
      { enabled: false, reason: 'Talha: MCP first' },
      {} as never,
      null,
    );

  async function owner(features: string[] = []) {
    const user = await userFactory(dataSource)({ features });
    const project = await projectFactory(dataSource)({
      userId: user.id,
      intakeCompletedAt: new Date(),
    });
    return { user, project, http: authedAgent(testApp.app, user) };
  }

  /** A run that hasn't started, as the queue or an unanswered card leaves it. */
  async function waitingRun(
    user: UserEntity,
    project: ProjectEntity,
    status: 'QUEUED' | 'AWAITING_APPROVAL',
  ) {
    const session = await dataSource.getRepository(AgentSessionEntity).save(
      dataSource.getRepository(AgentSessionEntity).create({
        projectId: project.id,
        userId: user.id,
      }),
    );
    return dataSource.getRepository(AgentRunEntity).save(
      dataSource.getRepository(AgentRunEntity).create({
        sessionId: session.id,
        projectId: project.id,
        userId: user.id,
        triggerMessageId: uuidv7(),
        status,
        promptVersion: 'test',
        ...(status === 'AWAITING_APPROVAL'
          ? {
              pendingApproval: {
                toolCallId: 't1',
                toolName: 'publish_site',
                input: {},
                assistantMessageId: uuidv7(),
              },
            }
          : {}),
      }),
    );
  }

  it('is off with no setting saved (YOUR-AI-PLAN YA6.2): the core opens on building with your own AI', async () => {
    const { http } = await owner();
    await dataSource.query(`DELETE FROM platform_settings WHERE key = 'builderChat.enabled'`);
    // Every process forgets its copy, as after a change in the admin.
    const redis = new Redis(process.env.REDIS_URL!);
    await redis.publish('platform-settings:changed', 'builderChat.enabled');
    await redis.quit();
    await vi.waitFor(async () => {
      const me = await http.get('/api/v1/me').expect(200);
      expect(me.body).toMatchObject({ builderChat: false });
    });
    const setting = (await admin.list()).find((row) => row.id === 'builderChat');
    expect(setting).toMatchObject({ everyone: false, updatedAt: null, on: [], off: [] });
  });

  it('tells signed-out pages whether our own database is on for everyone (EXTERNAL-BACKEND-PLAN EB0.25)', async () => {
    const status = async () =>
      (await request(testApp.app.getHttpServer()).get('/api/v1/platform/status').expect(200))
        .body as { builtInBackend: boolean };
    expect((await status()).builtInBackend).toBe(true);
    await admin.setEveryone(
      'builtInBackend',
      { enabled: false, reason: 'test' },
      {} as never,
      null,
    );
    expect((await status()).builtInBackend).toBe(false);
    await admin.setEveryone('builtInBackend', { enabled: true, reason: 'test' }, {} as never, null);
    expect((await status()).builtInBackend).toBe(true);
  });

  it("can't be turned on for everyone without an AI key (YA6.2)", async () => {
    const policy = testApp.app.get(BuilderChatPolicy);
    const ready = vi.spyOn(policy, 'aiReady').mockReturnValue(false);
    try {
      await expect(
        admin.setEveryone('builderChat', { enabled: true, reason: 'try' }, {} as never, null),
      ).rejects.toMatchObject({ response: { code: 'AI_NOT_SET_UP' } });
    } finally {
      ready.mockRestore();
    }
  });

  it('is on where its setting says so (the hosted product pins it): the session says so and nothing is refused', async () => {
    const { project, http } = await owner();
    const me = await http.get('/api/v1/me').expect(200);
    expect(me.body).toMatchObject({ builderChat: true });
    const setting = (await admin.list()).find((row) => row.id === 'builderChat');
    expect(setting).toMatchObject({ everyone: true, on: [], off: [] });
    const chat = await newChat(http, project.id);
    const sent = await http
      .post(`/api/v1/projects/${project.id}/sessions/${chat}/messages`)
      .send(message('Hello'));
    expect(sent.status).toBe(202);
  });

  it('off: the chat refuses, /me says so, and it is audited; an account that keeps it is untouched', async () => {
    const off = await owner();
    const kept = await owner(['builderChat']);
    const result = await switchOff();
    expect(result.feature).toMatchObject({
      everyone: false,
      on: [expect.objectContaining({ id: kept.user.id })],
    });

    expect((await off.http.get('/api/v1/me')).body).toMatchObject({ builderChat: false });
    const chat = await newChat(off.http, off.project.id);
    const refused = await off.http
      .post(`/api/v1/projects/${off.project.id}/sessions/${chat}/messages`)
      .send(message('Hello'));
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('BUILDER_CHAT_OFF');

    expect((await kept.http.get('/api/v1/me')).body).toMatchObject({ builderChat: true });
    const keptChat = await newChat(kept.http, kept.project.id);
    const sent = await kept.http
      .post(`/api/v1/projects/${kept.project.id}/sessions/${keptChat}/messages`)
      .send(message('Hello'));
    expect(sent.status).toBe(202);

    const audit = await dataSource
      .getRepository(AdminActionEntity)
      .findOneByOrFail({ action: 'platform.setting' });
    expect(audit).toMatchObject({
      targetType: 'platform',
      targetId: 'builderChat.enabled',
      reason: 'Talha: MCP first',
      before: { enabled: true },
      after: { enabled: false, cancelledRuns: 0 },
    });
  });

  it('on for everyone, but off for an account put on its list by email, audited (admin features, 2026-12-07)', async () => {
    const blocked = await owner();
    const other = await owner();
    const row = await admin.setAccount(
      'builderChat',
      { email: blocked.user.email.toUpperCase(), list: 'off', enabled: true },
      { admin: { email: 'ops@example.com' } } as never,
      null,
    );
    expect(row).toMatchObject({
      everyone: true,
      off: [expect.objectContaining({ id: blocked.user.id, email: blocked.user.email })],
    });
    expect((await blocked.http.get('/api/v1/me')).body).toMatchObject({ builderChat: false });
    expect((await other.http.get('/api/v1/me')).body).toMatchObject({ builderChat: true });
    const chat = await newChat(blocked.http, blocked.project.id);
    const refused = await blocked.http
      .post(`/api/v1/projects/${blocked.project.id}/sessions/${chat}/messages`)
      .send(message('Hello'));
    expect(refused.status).toBe(409);
    const audit = await dataSource
      .getRepository(AdminActionEntity)
      .findOneByOrFail({ action: 'feature.enable', targetId: blocked.user.id });
    expect(audit.after).toEqual({ features: [], featuresOff: ['builderChat'] });

    // Put on the "on" list instead, it leaves the "off" list: one list per account.
    await admin.setAccount(
      'builderChat',
      { email: blocked.user.email, list: 'on', enabled: true },
      {} as never,
      null,
    );
    expect((await blocked.http.get('/api/v1/me')).body).toMatchObject({ builderChat: true });
    await expect(
      admin.setAccount(
        'builderChat',
        { email: 'nobody@example.com', list: 'on', enabled: true },
        {} as never,
        null,
      ),
    ).rejects.toThrow('No account has that email.');
  });

  it('an email with an account on each product: the builder’s one goes on and off the list (2026-12-22)', async () => {
    const email = 'both@example.com';
    // The other product's account first: a lookup by email alone found this one.
    const bot = await userFactory(dataSource)({ email, product: 'bot', features: ['supabase'] });
    const pages = await userFactory(dataSource)({ email, product: 'pages' });
    const set = (enabled: boolean) =>
      admin.setAccount('supabase', { email, list: 'on', enabled }, {} as never, null);
    const listed = async () =>
      (await admin.list()).find((row) => row.id === 'supabase')?.on.map((account) => account.id);
    const featuresOf = async (id: string) =>
      (
        await dataSource.query<{ features: string[] }[]>(
          `SELECT features FROM users WHERE id = $1`,
          [id],
        )
      )[0]?.features;

    // One left on the other product's account isn't listed: it does nothing here.
    expect(await listed()).toEqual([]);
    expect((await set(true)).on.map((account) => account.id)).toEqual([pages.id]);
    expect(await featuresOf(pages.id)).toEqual(['supabase']);
    const me = await authedAgent(testApp.app, pages).get('/api/v1/me').expect(200);
    expect((me.body as { features: string[] }).features).toContain('supabase');

    expect((await set(false)).on).toEqual([]);
    expect(await featuresOf(pages.id)).toEqual([]);
    expect(await featuresOf(bot.id)).toEqual(['supabase']);
  });

  it('off: an unanswered card refuses its answer', async () => {
    const { user, project, http } = await owner();
    await switchOff();
    // One left waiting (made after the switch, so nothing cancelled it): its answer would start a run.
    const run = await waitingRun(user, project, 'AWAITING_APPROVAL');
    const answered = await http
      .post(`/api/v1/projects/${project.id}/runs/${run.id}/approvals`)
      .send({ toolCallId: 't1', approved: true });
    expect(answered.status).toBe(409);
    expect(JSON.stringify(answered.body)).toContain('BUILDER_CHAT_OFF');
  });

  it('switching off cancels runs that had not started, except for accounts that keep the chat', async () => {
    const off = await owner();
    const kept = await owner(['builderChat']);
    const queued = await waitingRun(off.user, off.project, 'QUEUED');
    const asking = await waitingRun(off.user, off.project, 'AWAITING_APPROVAL');
    const keptRun = await waitingRun(kept.user, kept.project, 'QUEUED');
    const result = await switchOff();
    expect(result.cancelledRuns).toBe(2);
    const status = async (id: string) =>
      (await dataSource.getRepository(AgentRunEntity).findOneByOrFail({ id })).status;
    expect(await status(queued.id)).toBe('CANCELLED');
    expect(await status(asking.id)).toBe('ABORTED');
    expect(await status(keptRun.id)).toBe('QUEUED');
    // Switching off again finds nothing more to cancel and changes nothing.
    expect((await switchOff()).cancelledRuns).toBe(0);
  });

  it('off: a new project opens in the builder, and one waiting for its first message can open too', async () => {
    const { user, http } = await owner();
    const waiting = await projectFactory(dataSource)({ userId: user.id });
    await switchOff();
    const created = await http.post('/api/v1/projects').send({ name: 'Pool Pros' }).expect(201);
    expect((created.body as { intakeCompletedAt: string | null }).intakeCompletedAt).not.toBeNull();
    await http.post(`/api/v1/projects/${waiting.id}/intake/complete`).expect(201);
    const row = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: waiting.id });
    expect(row.intakeCompletedAt).not.toBeNull();
  });

  it('on: a new project still waits for its first message', async () => {
    const { http } = await owner();
    const created = await http.post('/api/v1/projects').send({ name: 'Pool Pros' }).expect(201);
    expect((created.body as { intakeCompletedAt: string | null }).intakeCompletedAt).toBeNull();
  });
});
