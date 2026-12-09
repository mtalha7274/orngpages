/* oxlint-disable no-await-in-loop -- Database transactions, dependent workflows and browser journeys require ordered operations. */
import 'reflect-metadata';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { Request, Response } from 'express';
import { chromium } from 'playwright';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
const DEFAULT_THEME = THEME_PRESETS[0]!.theme;
import { SiteBuildService } from '../../src/code/build/site-build.service';
import { renderCodeSite } from '../../src/code/publish/render-code-site';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AppActionsSchema,
  AppAuthSchema,
  AppSchemaSchema,
  DEFAULT_APP_SETTINGS,
  compileRule,
  evaluateRule,
  loadRule,
} from '@repo/shared/app';
import { AppDbService } from '../../src/apps/app-db.service';
import { RuntimeDataService, type RuntimeSite } from '../../src/apps/runtime/runtime-data.service';
import { RuntimeAuthService, tokenHash } from '../../src/apps/runtime/runtime-auth.service';
import { RuntimeController } from '../../src/apps/runtime/runtime.controller';
import { RuntimeSiteGuard } from '../../src/apps/runtime/runtime-site.guard';
import { AppSiteService } from '../../src/apps/app-api/app-site.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { AnalyticsCollectorService } from '../../src/analytics/collector.service';
import { MAIL_TRANSPORT } from '../../src/mail/mail.tokens';
import { StorageService } from '../../src/storage/storage.service';
import { ENTITIES } from '../../src/database/entities';
import { uuidv7 } from 'uuidv7';
import { statePut } from '../../src/apps/runtime/runtime-state';
import {
  AppAllowanceService,
  assertRecordRoom,
  assertRoom,
  assertSignupRoom,
  countRecords,
} from '../../src/apps/usage/app-allowance.service';
import { appAllowance, PREVIEW_APP_ALLOWANCE } from '@repo/shared/plans';
import { InMemoryMailTransport } from '../fakes/in-memory-mail-transport';
import { InMemoryStorageService } from '../fakes/in-memory-storage';
import { projectFactory, userFactory } from '../factories';
import { resetState, closeResetStateConnection } from './reset';

const own = 'ownerId == auth.id';
const schema = AppSchemaSchema.parse({
  version: 1,
  collections: {
    tasks: {
      label: 'Tasks',
      kind: 'user-data',
      fields: {
        title: { type: 'text', required: true },
        ownerId: { type: 'text', required: true },
        privateNote: { type: 'text', personal: true, read: own },
        internal: { type: 'text', hidden: true },
      },
      rules: {
        list: own,
        view: own,
        create: 'signedIn && data.ownerId == auth.id',
        update: `${own} && data.ownerId == auth.id`,
        delete: own,
      },
      unique: [['ownerId', 'title']],
    },
    listings: {
      label: 'Listings',
      kind: 'user-data',
      fields: { title: { type: 'text' }, ownerId: { type: 'text' } },
      rules: {
        list: 'true',
        view: 'true',
        create: 'signedIn && data.ownerId == auth.id',
        update: own,
        delete: own,
      },
    },
    requests: {
      label: 'Connection requests',
      kind: 'user-data',
      fields: { sourceId: { type: 'text' }, targetId: { type: 'text' } },
      rules: {
        list: 'sourceId == auth.id',
        view: 'sourceId == auth.id',
        create: 'signedIn && data.sourceId == auth.id && data.targetId != auth.id',
      },
      actionAccess: { list: ['connect'] },
      unique: [['sourceId', 'targetId']],
    },
    connections: {
      label: 'Connections',
      kind: 'user-data',
      fields: { leftId: { type: 'text' }, rightId: { type: 'text' } },
      rules: {
        list: 'signedIn && (leftId == auth.id || rightId == auth.id)',
        view: 'signedIn && (leftId == auth.id || rightId == auth.id)',
        create: 'false',
      },
      actionAccess: { list: ['connect'], create: ['connect'] },
      unique: [['leftId', 'rightId']],
    },
    // Dev Connections 2026-11-10: likes under the "own" preset (nobody reads another's like) and matches made only
    // by the action. The action's query must still see the like back.
    hearts: {
      label: 'Hearts',
      kind: 'user-data',
      access: 'own',
      fields: { fromId: { type: 'text', required: true }, toId: { type: 'text', required: true } },
      unique: [['fromId', 'toId']],
    },
    pairs: {
      label: 'Pairs',
      kind: 'user-data',
      access: 'participants:aId,bId',
      fields: { aId: { type: 'text', required: true }, bId: { type: 'text', required: true } },
      actionAccess: { create: ['heart'] },
    },
    members: {
      label: 'Members',
      kind: 'user-data',
      fields: { conversationId: { type: 'text' }, userId: { type: 'text' } },
      rules: {
        list: 'userId == auth.id',
        view: 'userId == auth.id',
        create: 'data.userId == auth.id',
      },
    },
    messages: {
      label: 'Messages',
      kind: 'user-data',
      fields: {
        conversationId: { type: 'text' },
        body: { type: 'text' },
        senderId: { type: 'text' },
      },
      rules: {
        list: "signedIn && exists('members','conversationId',conversationId,'userId',auth.id)",
        view: "signedIn && exists('members','conversationId',conversationId,'userId',auth.id)",
        create:
          "signedIn && data.senderId == auth.id && exists('members','conversationId',data.conversationId,'userId',auth.id)",
      },
    },
  },
});
const actions = AppActionsSchema.parse({
  version: 1,
  actions: {
    connect: {
      input: { targetId: 'id' },
      steps: {
        reciprocal: {
          op: 'query',
          collection: 'requests',
          where: { sourceId: { $ref: 'input.targetId' }, targetId: { $ref: 'auth.id' } },
          as: 'reciprocal',
        },
        allowed: {
          op: 'assert',
          value: { $op: 'gt', args: [{ $op: 'length', args: [{ $ref: 'reciprocal' }] }, 0] },
          message: 'A reciprocal request is required',
        },
        pair: {
          op: 'set',
          value: { $op: 'sort', args: [[{ $ref: 'auth.id' }, { $ref: 'input.targetId' }]] },
          as: 'pair',
        },
        existing: {
          op: 'query',
          collection: 'connections',
          where: { leftId: { $ref: 'pair.0' }, rightId: { $ref: 'pair.1' } },
          as: 'existing',
        },
        choose: {
          op: 'if',
          value: { $op: 'gt', args: [{ $op: 'length', args: [{ $ref: 'existing' }] }, 0] },
          // oxlint-disable-next-line unicorn/no-thenable -- A declarative branch array is not a Promise callback.
          then: ['reuse'],
          otherwise: ['create'],
        },
        reuse: { op: 'set', value: { $ref: 'existing.0' }, as: 'connection' },
        create: {
          op: 'create',
          collection: 'connections',
          value: { leftId: { $ref: 'pair.0' }, rightId: { $ref: 'pair.1' } },
          as: 'connection',
        },
      },
      run: ['reciprocal', 'allowed', 'pair', 'existing', 'choose'],
      result: { $ref: 'connection' },
    },
    heart: {
      input: { toId: 'string' },
      steps: {
        save: {
          op: 'create',
          collection: 'hearts',
          value: { fromId: { $ref: 'auth.id' }, toId: { $ref: 'input.toId' } },
        },
        back: {
          op: 'query',
          collection: 'hearts',
          where: { fromId: { $ref: 'input.toId' }, toId: { $ref: 'auth.id' } },
          as: 'back',
        },
        mutual: {
          op: 'if',
          value: { $op: 'gt', args: [{ $op: 'length', args: [{ $ref: 'back' }] }, 0] },
          // oxlint-disable-next-line unicorn/no-thenable -- A declarative branch array is not a Promise callback.
          then: ['pair'],
        },
        pair: {
          op: 'create',
          collection: 'pairs',
          value: { aId: { $ref: 'auth.id' }, bId: { $ref: 'input.toId' } },
          as: 'pair',
        },
      },
      run: ['save', 'back', 'mutual'],
      // The rows it read come back as the caller may see them: another person's like is only its id.
      result: {
        mutual: { $op: 'gt', args: [{ $op: 'length', args: [{ $ref: 'back' }] }, 0] },
        back: { $ref: 'back' },
        pair: { $ref: 'pair' },
      },
    },
    addTask: {
      input: { title: 'string' },
      steps: {
        save: {
          op: 'create',
          collection: 'tasks',
          value: { title: { $ref: 'input.title' }, ownerId: { $ref: 'auth.id' } },
          as: 'task',
        },
      },
      run: ['save'],
      result: { $ref: 'task' },
    },
    rollback: {
      input: { title: 'string' },
      steps: {
        save: {
          op: 'create',
          collection: 'tasks',
          value: { title: { $ref: 'input.title' }, ownerId: { $ref: 'auth.id' } },
        },
        fail: { op: 'assert', value: false, message: 'Deliberate failure' },
      },
      run: ['save', 'fail'],
    },
  },
});

/** The collections a page stream said changed, in order. */
const changed = (text: string) =>
  [...text.matchAll(/event: change\ndata: (\{[^\n]*\})/g)].map(
    (match) => (JSON.parse(match[1]!) as { collection: string }).collection,
  );

describe('general-purpose managed apps', () => {
  let db: DataSource,
    scope: AppDbService,
    redis: Redis,
    app: NestExpressApplication,
    data: RuntimeDataService;
  const mail = new InMemoryMailTransport(),
    storage = new InMemoryStorageService();
  let site: RuntimeSite,
    other: RuntimeSite,
    a: { id: string; cookie: string },
    b: { id: string; cookie: string };
  let localHost = '',
    localOrigin = '',
    ownerEmail = '',
    projectName = '';
  const renderedFiles = new Map<string, { contentType: string; body: string }>();
  const host = 'application.test',
    origin = `http://${host}`,
    base = '/_api/v1';
  const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, cookie?: string) => {
    const client = request(app.getHttpServer());
    const req = client[method](`${base}${path}`)
      .set('Host', host)
      .set('Origin', origin)
      .set('X-Orngpages-App', '1');
    return cookie ? req.set('Cookie', cookie) : req;
  };
  async function login(email: string) {
    await api('post', '/auth/request').send({ email }).expect(200);
    const token = /token=([0-9a-f]+)/.exec(mail.sent.at(-1)!.text)![1]!;
    const response = await api('get', `/auth/verify?token=${token}`).expect(302);
    const cookie = (response.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const me = await api('get', '/auth/me', cookie).expect(200);
    return { id: me.body.user.id as string, cookie, token };
  }
  beforeAll(async () => {
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    await resetState(db);
    const owner = await userFactory(db)();
    const p = await projectFactory(db)({ userId: owner.id });
    const p2 = await projectFactory(db)({ userId: owner.id });
    ownerEmail = owner.email;
    projectName = p.name;
    site = {
      projectId: p.id,
      env: 'live',
      definition: {
        schema,
        settings: DEFAULT_APP_SETTINGS,
        auth: AppAuthSchema.parse({ version: 1 }),
        actions,
      },
    };
    other = { ...site, projectId: p2.id };
    const config = new AppConfigService({
      DATABASE_URL: process.env.DATABASE_URL,
      INTERACTIVE_APPS_ENABLED: 'true',
      ROOT_DOMAIN: 'test',
      APP_URL: 'http://dashboard.test',
      API_URL: 'http://api.test',
      SITES_CNAME_TARGET: 'sites.test',
      SITES_IPV4: '127.0.0.1',
      TLS_ASK_SECRET: 'integration-preview-secret-123',
      // Sign-in sends an email (through the fake transport below), so the mail config must validate.
      EMAIL_FROM: 'OrngPages <hello@notify.lvh.me>',
      RESEND_API_KEY: 're_test_unused',
      // Live allowances follow the plan; with billing off everyone is on Pro.
      BILLING_ENABLED: 'false',
    });
    redis = new Redis(process.env.REDIS_URL!);
    scope = new AppDbService(db, config);
    const module = await Test.createTestingModule({
      controllers: [RuntimeController],
      providers: [
        RuntimeDataService,
        RuntimeAuthService,
        RuntimeSiteGuard,
        AppAllowanceService,
        { provide: AppDbService, useValue: scope },
        { provide: AppConfigService, useValue: config },
        { provide: getDataSourceToken(), useValue: db },
        { provide: REDIS_CLIENT, useValue: redis },
        { provide: MAIL_TRANSPORT, useValue: mail },
        { provide: StorageService, useValue: storage },
        // ANALYTICS-SEO-PLAN AS2.6: sign-ups are counted; not what this test is about.
        { provide: AnalyticsCollectorService, useValue: { action: () => Promise.resolve() } },
        {
          provide: AppSiteService,
          useValue: {
            resolveCurrent: (h: string) =>
              Promise.resolve(h === host || h === localHost ? site : null),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((req: Request, res: Response, next: () => void) => {
      if (req.path.startsWith('/_api/')) return next();
      const path =
        req.path === '/'
          ? 'index.html'
          : req.path.startsWith('/_assets/')
            ? req.path.slice(1)
            : `${req.path.slice(1)}/index.html`;
      const file = renderedFiles.get(path) ?? renderedFiles.get('app-shell.html');
      if (!file) return next();
      res.type(file.contentType).send(file.body);
    });
    await app.listen(0, '127.0.0.1');
    localOrigin = await app.getUrl();
    localHost = new URL(localOrigin).host;
    data = app.get(RuntimeDataService);
    a = await login('visitor-a@example.com');
    b = await login('visitor-b@example.com');
  }, 60_000);
  afterAll(async () => {
    await app?.close();
    await redis?.quit();
    await db?.destroy();
    await closeResetStateConnection();
  });
  it('issues single-use magic links and host-scoped visitor sessions', async () => {
    const visitor = await login('visitor-c@example.com');
    // OFFER-PLAN OF3.10: sent as the app, with replies going to its owner.
    expect(mail.sent.at(-1)).toMatchObject({
      to: 'visitor-c@example.com',
      fromName: projectName,
      replyTo: ownerEmail,
    });
    await api('get', `/auth/verify?token=${visitor.token}`).expect(403);
    await request(app.getHttpServer())
      .get(`${base}/auth/me`)
      .set('Host', 'intruder.test')
      .set('Cookie', visitor.cookie)
      .expect(404);
    await api('post', '/auth/logout', visitor.cookie).send({}).expect(200);
    expect((await api('get', '/auth/me', visitor.cookie)).body.user).toBeNull();
  });
  it('persists tasks, enforces ownership and field permissions, and rejects forged ownership', async () => {
    const created = await api('post', '/collections/tasks', a.cookie)
      .send({ title: 'Private task', ownerId: a.id, privateNote: 'A secret' })
      .expect(201);
    expect(created.body.privateNote).toBe('A secret');
    expect(
      (await api('post', '/collections/tasks/query', b.cookie).send({}).expect(200)).body.records,
    ).toEqual([]);
    await api('get', `/collections/tasks/${created.body.id}`, b.cookie).expect(404);
    await api('patch', `/collections/tasks/${created.body.id}`, b.cookie)
      .send({ title: 'Stolen' })
      .expect(403);
    await api('patch', `/collections/tasks/${created.body.id}`, a.cookie)
      .send({ ownerId: b.id })
      .expect(403);
    await api('post', '/collections/tasks', a.cookie)
      .send({ title: 'Forged', ownerId: b.id })
      .expect(403);
    await api('post', '/collections/tasks', a.cookie)
      .send({ title: 'Hidden', ownerId: a.id, internal: 'secret' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`${base}/collections/tasks`)
      .set('Host', host)
      .send({ title: 'CSRF', ownerId: a.id })
      .expect(403);
  });
  it('composes public user submissions separately from private portal data', async () => {
    await api('post', '/collections/listings', a.cookie)
      .send({ title: 'Public directory listing', ownerId: a.id })
      .expect(201);
    const result = await api('post', '/collections/listings/query').send({}).expect(200);
    expect(result.body.records[0].title).toBe('Public directory listing');
    expect(
      (await api('post', '/collections/tasks/query').send({}).expect(200)).body.records,
    ).toEqual([]);
  });
  it('runs atomic workflows with idempotency and concurrent uniqueness', async () => {
    const send = () =>
      api('post', '/actions/addTask', a.cookie).send({
        input: { title: 'Idempotent task' },
        idempotencyKey: 'same-command',
      });
    const [first, second] = await Promise.all([send(), send()]);
    expect(first.status).toBe(200);
    expect(second.body.result.id).toBe(first.body.result.id);
    await api('post', '/actions/addTask', a.cookie)
      .send({ input: { title: 'Different input' }, idempotencyKey: 'same-command' })
      .expect(409);
    const before = await scope.withAppScope(site.projectId, 'live', (s) =>
      s.manager.query(`SELECT count(*)::int AS n FROM app_runtime_state WHERE kind='event'`),
    );
    await api('post', '/actions/rollback', a.cookie)
      .send({ input: { title: 'Must roll back' }, idempotencyKey: 'rollback-command' })
      .expect(400);
    const rolled = await api('post', '/collections/tasks/query', a.cookie)
      .send({ where: { title: 'Must roll back' } })
      .expect(200);
    expect(rolled.body.records).toEqual([]);
    const after = await scope.withAppScope(site.projectId, 'live', (s) =>
      s.manager.query(`SELECT count(*)::int AS n FROM app_runtime_state WHERE kind='event'`),
    );
    expect(after).toEqual(before);
    const counter = await scope.withAppScope(site.projectId, 'live', (s) =>
      s.manager.query<{ next: string }[]>(
        `SELECT value->>'next' AS next FROM app_runtime_state WHERE kind='counter' AND key='events'`,
      ),
    );
    const pair = await Promise.all([
      api('post', '/collections/tasks', a.cookie).send({ title: 'Concurrent', ownerId: a.id }),
      api('post', '/collections/tasks', a.cookie).send({ title: 'Concurrent', ownerId: a.id }),
    ]);
    expect(pair.map((r) => r.status).toSorted((left, right) => left - right)).toEqual([201, 409]);
    const events = await scope.withAppScope(site.projectId, 'live', (s) =>
      s.manager.query<{ key: string }[]>(
        `SELECT key FROM app_runtime_state WHERE kind='event' ORDER BY key DESC LIMIT 1`,
      ),
    );
    expect(events[0]!.key).toMatch(/^\d{20}$/);
    expect(BigInt(events[0]!.key)).toBe(BigInt(counter[0]!.next) + 1n);
  });
  it('composes mutual matching from ordinary data and actions, with no app-specific server recipe', async () => {
    await api('post', '/collections/requests', a.cookie)
      .send({ sourceId: a.id, targetId: b.id })
      .expect(201);
    await api('post', '/actions/connect', a.cookie)
      .send({ input: { targetId: b.id }, idempotencyKey: 'before-mutual' })
      .expect(400);
    await api('post', '/collections/connections', a.cookie)
      .send({ leftId: a.id, rightId: b.id })
      .expect(403);
    await api('post', '/collections/requests', b.cookie)
      .send({ sourceId: b.id, targetId: a.id })
      .expect(201);
    const [left, right] = await Promise.all([
      api('post', '/actions/connect', a.cookie).send({
        input: { targetId: b.id },
        idempotencyKey: 'mutual-left',
      }),
      api('post', '/actions/connect', b.cookie).send({
        input: { targetId: a.id },
        idempotencyKey: 'mutual-right',
      }),
    ]);
    expect(left.status).toBe(200);
    expect(right.status).toBe(200);
    expect(left.body.result.id).toBe(right.body.result.id);
    expect(
      (await api('post', '/collections/connections/query').send({}).expect(200)).body.records,
    ).toEqual([]);
  });
  it("lets an action read other people's records under the own preset, and cuts its result to the caller's view", async () => {
    // B likes A first: nothing to match yet.
    const first = await api('post', '/actions/heart', b.cookie)
      .send({ input: { toId: a.id }, idempotencyKey: 'heart-b' })
      .expect(200);
    expect(first.body.result).toMatchObject({ mutual: false, back: [] });
    // A can't list B's like directly.
    const visible = await api('post', '/collections/hearts/query', a.cookie).send({}).expect(200);
    expect(visible.body.records).toEqual([]);
    // A likes B back: the action sees B's like, so it's a match.
    const second = await api('post', '/actions/heart', a.cookie)
      .send({ input: { toId: b.id }, idempotencyKey: 'heart-a' })
      .expect(200);
    expect(second.body.result.mutual).toBe(true);
    expect(second.body.result.pair).toMatchObject({ aId: a.id, bId: b.id });
    // The like it read is B's: A gets its id and nothing else.
    expect(second.body.result.back).toHaveLength(1);
    expect(Object.keys(second.body.result.back[0] as object)).toEqual(['id']);
    // Both see the match.
    const pairs = await api('post', '/collections/pairs/query', b.cookie).send({}).expect(200);
    expect(pairs.body.records).toHaveLength(1);
  });
  it("stops the preview at the account's pool, counted across its projects (OFFER-PLAN OF4, UP0.2)", async () => {
    const preview: RuntimeSite = { ...site, env: 'preview' };
    // Billing is off in tests, so the owner is on Pro: its preview pool is for all their projects together.
    const pool = appAllowance('preview', 'pro');
    try {
      await scope.withAppScope(site.projectId, 'preview', async (s) => {
        for (let i = 0; i < pool.accounts - 1; i += 1)
          await statePut(s, 'user', `seed-${i}`, {
            id: uuidv7(),
            email: `t${i}@x.test`,
            role: 'member',
          });
        // The AI's temporary test accounts expire, so they never count.
        await statePut(
          s,
          'user',
          'ai-check',
          { id: uuidv7(), email: 'ai@x.test', role: 'member' },
          new Date(Date.now() + 60_000),
        );
      });
      // The last place in the pool is taken in the owner's other project.
      await scope.withAppScope(other.projectId, 'preview', (s) =>
        statePut(s, 'user', 'other-project', {
          id: uuidv7(),
          email: 'other@x.test',
          role: 'member',
        }),
      );
      // The preview's instant sign-in (its signed preview host isn't set up here, so it's called directly).
      await expect(
        app
          .get(RuntimeAuthService)
          .previewSignIn(
            preview,
            'one-more@example.com',
            { headers: { host: 'preview.test' }, protocol: 'https' } as unknown as Request,
            { cookie: () => undefined } as unknown as Response,
          ),
      ).rejects.toThrow(
        `Your previews' test data is full (${pool.accounts} test accounts across your projects`,
      );
      await expect(
        scope.withAppScope(site.projectId, 'preview', (s) =>
          assertRoom(s, 'records', { ...pool, records: 0 }),
        ),
      ).rejects.toThrow('Delete some in Cloud → Database');
      const allowances = app.get(AppAllowanceService);
      const previewUsage = await allowances.usage(site.projectId, 'preview');
      expect(previewUsage.accounts).toEqual({ used: pool.accounts, limit: pool.accounts });
      expect(previewUsage.storage.limit).toBe(pool.storageBytes);
      const liveUsage = await allowances.usage(site.projectId, 'live');
      expect(liveUsage.accounts.limit).toBe(appAllowance('live', 'pro').accounts);
      expect(liveUsage.accounts.used).toBeGreaterThanOrEqual(2);
      expect(liveUsage.records.used).toBeGreaterThan(0);
    } finally {
      for (const projectId of [site.projectId, other.projectId]) {
        // eslint-disable-next-line no-await-in-loop -- two projects, each its own scope
        await scope.withAppScope(projectId, 'preview', (s) =>
          s.manager.query(`DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env='preview'`, [
            projectId,
          ]),
        );
      }
    }
  });
  it('logs app emails, shares storage across the account, and enforces the live ceilings and write limit (OFFER-PLAN OF3, OF6)', async () => {
    // OF3.3: every sign-in link is logged for the owner's monthly metering, as the app role.
    const [logged] = await db.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM app_email_log WHERE "projectId" = $1 AND env = 'live' AND kind = 'sign_in'`,
      [site.projectId],
    );
    expect(logged!.n).toBeGreaterThanOrEqual(2);
    const allowances = app.get(AppAllowanceService);
    expect((await allowances.usage(site.projectId, 'live')).emails).toMatchObject({
      limit: 5_000,
      debt: 0,
    });
    expect((await allowances.usage(site.projectId, 'preview')).emails).toBeNull();

    // OF3.6: live file storage is the whole account's, so another project's files count here too.
    await scope.withAppScope(other.projectId, 'live', (s) =>
      statePut(s, 'file', 'shared-storage', { key: 'x', size: 123_456 }),
    );
    try {
      expect((await allowances.usage(site.projectId, 'live')).storage.used).toBeGreaterThanOrEqual(
        123_456,
      );
      await expect(
        scope.withAppScope(site.projectId, 'live', (s) =>
          assertRoom(s, 'storageBytes', { ...PREVIEW_APP_ALLOWANCE, storageBytes: 100_000 }),
        ),
      ).rejects.toThrow("can't take more uploads");
    } finally {
      await scope.withAppScope(other.projectId, 'live', (s) =>
        s.manager.query(`DELETE FROM app_runtime_state WHERE "projectId"=$1 AND kind='file'`, [
          other.projectId,
        ]),
      );
    }

    // OF6.1 / OF6.6: past the allowance a live app goes on; only the safety ceilings stop it.
    await expect(
      scope.withAppScope(site.projectId, 'live', async (s) => {
        s.recordCeiling = await countRecords(s);
        await assertRecordRoom(s);
      }),
    ).rejects.toThrow("This app can't save anything new right now");
    await expect(
      scope.withAppScope(site.projectId, 'live', (s) =>
        assertSignupRoom(s, { ...PREVIEW_APP_ALLOWANCE, accounts: 1 }),
      ),
    ).rejects.toThrow("This app isn't taking new sign-ups right now");
    await scope.withAppScope(site.projectId, 'live', (s) =>
      assertSignupRoom(s, { ...PREVIEW_APP_ALLOWANCE, accounts: 10_000 }),
    );

    // OF6.3: 30 writes a minute per user on a live app.
    const writes = `app-writes:${tokenHash(`${site.projectId}:user:${a.id}`)}`;
    await redis.set(writes, '30', 'EX', 60);
    try {
      await api('post', '/collections/tasks', a.cookie)
        .send({ title: 'One too many', ownerId: a.id })
        .expect(429);
    } finally {
      await redis.del(writes);
    }
  });

  it('keeps projects and preview environments isolated under RLS', async () => {
    const caller = {
      isOwner: false,
      auth: { id: a.id, email: 'visitor-a@example.com', role: 'member' },
      now: new Date(),
    };
    expect((await data.query(other, 'tasks', {}, caller)).records).toEqual([]);
    expect((await data.query({ ...site, env: 'preview' }, 'tasks', {}, caller)).records).toEqual(
      [],
    );
    await scope.withAppScope(other.projectId, 'live', async (s) => {
      expect(await s.manager.query(`SELECT * FROM app_records`)).toEqual([]);
      expect(await s.manager.query(`SELECT * FROM app_runtime_state`)).toEqual([]);
    });
  });
  it('authorizes related private messages using current membership and SQL/evaluator parity', async () => {
    await api('post', '/collections/members', a.cookie)
      .send({ conversationId: 'thread-a', userId: a.id })
      .expect(201);
    await api('post', '/collections/messages', a.cookie)
      .send({ conversationId: 'thread-a', senderId: a.id, body: 'Private message' })
      .expect(201);
    expect(
      (await api('post', '/collections/messages/query', a.cookie).send({}).expect(200)).body
        .records,
    ).toHaveLength(1);
    expect(
      (await api('post', '/collections/messages/query', b.cookie).send({}).expect(200)).body
        .records,
    ).toEqual([]);
    await api('post', '/collections/messages', b.cookie)
      .send({ conversationId: 'thread-a', senderId: b.id, body: 'Intrusion' })
      .expect(403);
    const col = schema.collections.tasks!,
      source = col.rules.list!;
    await scope.withAppScope(site.projectId, 'live', async (s) => {
      const rows = await s.records.find({ where: { ...s.where, collection: 'tasks' } });
      for (const auth of [null, { id: a.id, role: 'member' }, { id: b.id, role: 'member' }]) {
        const caller = { isOwner: false, auth, now: new Date() };
        const compiled = compileRule(source, 'list', col, caller, { alias: 'r' });
        const actual = await s.manager.query<{ id: string }[]>(
          `SELECT r.id FROM app_records r WHERE r.collection='tasks' AND ${compiled.sql} ORDER BY r.id`,
          compiled.params,
        );
        const expected = rows
          .filter((r) => evaluateRule(loadRule(source, 'list', col), col, r, caller))
          .map((r) => r.id)
          .toSorted();
        expect(actual.map((r) => r.id)).toEqual(expected);
      }
    });
  });
  it('delivers authorized committed live events and rechecks membership on replay', async () => {
    const membership = await api('post', '/collections/members', b.cookie)
      .send({ conversationId: 'thread-a', userId: b.id })
      .expect(201);
    const connection = httpRequest(`${localOrigin}/_api/v1/live/messages`, {
      headers: { Host: host, Cookie: b.cookie, Accept: 'text/event-stream' },
    });
    const timer = setTimeout(() => connection.destroy(new Error('Live event timed out')), 7000);
    let stream: IncomingMessage | undefined;
    try {
      stream = await new Promise<IncomingMessage>((resolve, reject) => {
        connection.on('response', resolve);
        connection.on('error', reject);
        connection.end();
      });
      expect(stream.statusCode).toBe(200);
      const iterator = stream[Symbol.asyncIterator]();
      await iterator.next();
      await api('post', '/collections/messages', a.cookie)
        .send({ conversationId: 'thread-a', senderId: a.id, body: 'Live message' })
        .expect(201);
      let received = '';
      while (!received.includes('event: change')) {
        const part = await iterator.next();
        if (part.done) throw new Error('Live stream ended early');
        received += String(part.value);
      }
      expect(received).toContain('event: change');
      expect(received).not.toContain('Live message');
      stream.destroy();
      connection.destroy();
      await scope.withAppScope(site.projectId, 'live', (s) =>
        s.records.softDelete({ ...s.where, id: membership.body.id as string }),
      );
      const cursor = /id: ([0-9a-f-]+)/.exec(received)![1]!;
      const replay = httpRequest(`${localOrigin}/_api/v1/live/messages`, {
        headers: { Host: host, Cookie: b.cookie, 'Last-Event-ID': cursor },
      });
      const replayStream = await new Promise<IncomingMessage>((resolve, reject) => {
        replay.on('response', resolve);
        replay.on('error', reject);
        replay.end();
      });
      let replayed = '';
      replayStream.on('data', (chunk: Buffer) => {
        replayed += chunk.toString();
      });
      try {
        await api('post', '/collections/messages', a.cookie)
          .send({ conversationId: 'thread-a', senderId: a.id, body: 'After revocation' })
          .expect(201);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        expect(replayed).not.toContain('event: change');
      } finally {
        replayStream.destroy();
        replay.destroy();
      }
    } finally {
      clearTimeout(timer);
      stream?.destroy();
      connection.destroy();
    }
  });
  /** A page's one live stream (`live?c=`), read as text as it arrives. */
  async function openLive(collections: string, cookie: string, lastEventId?: string) {
    const connection = httpRequest(`${localOrigin}/_api/v1/live?c=${collections}`, {
      headers: {
        Host: host,
        Cookie: cookie,
        Accept: 'text/event-stream',
        ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
      },
    });
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      connection.on('response', resolve);
      connection.on('error', reject);
      connection.end();
    });
    let text = '';
    response.on('data', (chunk: Buffer) => {
      text += chunk.toString();
    });
    response.on('error', () => undefined);
    return {
      status: response.statusCode,
      text: () => text,
      until: async (pattern: RegExp, ms = 5000) => {
        const end = Date.now() + ms;
        while (!pattern.test(text)) {
          if (Date.now() > end) throw new Error(`Live stream never said ${pattern}: ${text}`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      },
      close: () => {
        response.destroy();
        connection.destroy();
      },
    };
  }
  it('carries every collection a page watches on one stream, each change tagged with its collection', async () => {
    for (const key of await redis.keys('app-*rate*')) await redis.del(key);
    for (const key of await redis.keys('app-writes*')) await redis.del(key);
    const page = await openLive('tasks,listings,members,hearts', a.cookie);
    try {
      expect(page.status).toBe(200);
      await page.until(/event: ready\ndata: \{"resumed":false\}/);
      const resume = /^id: (\S+)$/m.exec(page.text())![1]!;
      await api('post', '/collections/tasks', a.cookie)
        .send({ title: `Live ${uuidv7()}`, ownerId: a.id })
        .expect(201);
      await page.until(/"collection":"tasks"/);
      await api('post', '/collections/listings', a.cookie)
        .send({ title: 'Live listing', ownerId: a.id })
        .expect(201);
      await api('post', '/collections/members', a.cookie)
        .send({ conversationId: 'live-room', userId: a.id })
        .expect(201);
      await api('post', '/collections/hearts', a.cookie)
        .send({ fromId: a.id, toId: uuidv7() })
        .expect(201);
      await page.until(/"collection":"hearts"/);
      await page.until(/"collection":"members"/);
      expect(new Set(changed(page.text()))).toEqual(
        new Set(['tasks', 'listings', 'members', 'hearts']),
      );
      // A collection the page doesn't watch says nothing on it.
      await api('post', '/collections/messages', a.cookie)
        .send({ conversationId: 'thread-a', senderId: a.id, body: 'Not watched' })
        .expect(201);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(changed(page.text())).not.toContain('messages');
      page.close();

      // Reconnecting with the last id replays what happened meanwhile, for each collection, and says it resumed.
      await api('post', '/collections/listings', a.cookie)
        .send({ title: 'While away', ownerId: a.id })
        .expect(201);
      const back = await openLive('tasks,listings,members,hearts', a.cookie, resume);
      try {
        await back.until(/"resumed":true/);
        await back.until(/"collection":"listings"/);
        expect(new Set(changed(back.text()))).toEqual(
          new Set(['tasks', 'listings', 'members', 'hearts']),
        );
      } finally {
        back.close();
      }
    } finally {
      page.close();
    }
    // Another person's own records (hearts under "own") never reach them, even tagged.
    const stranger = await openLive('hearts', b.cookie);
    try {
      await stranger.until(/event: ready/);
      await api('post', '/collections/hearts', a.cookie)
        .send({ fromId: a.id, toId: uuidv7() })
        .expect(201);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(changed(stranger.text())).toEqual([]);
    } finally {
      stranger.close();
    }
  });
  it('keeps two tabs and a reload under the cap, and gives a closed stream its place back at once', async () => {
    for (const key of await redis.keys('app-*rate*')) await redis.del(key);
    const key = `app-live-pages:${tokenHash(`${site.projectId}:live:${b.id}`)}`;
    const count = () => redis.zcard(key);
    const watched = 'tasks,listings,members,messages';
    const tabOne = await openLive(watched, b.cookie);
    const tabTwo = await openLive(watched, b.cookie);
    // A reload: the new page's stream opens before the old one is gone.
    const reloaded = await openLive(watched, b.cookie);
    tabOne.close();
    try {
      expect([tabOne.status, tabTwo.status, reloaded.status]).toEqual([200, 200, 200]);
      const deadline = Date.now() + 2000;
      while ((await count()) > 2 && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 50));
      expect(await count()).toBe(2);
      // Five pages at once at most; the sixth waits for one to close.
      const more = [
        await openLive(watched, b.cookie),
        await openLive(watched, b.cookie),
        await openLive(watched, b.cookie),
      ];
      try {
        expect(more.map((stream) => stream.status)).toEqual([200, 200, 200]);
        const refused = await openLive(watched, b.cookie);
        expect(refused.status).toBe(429);
        refused.close();
        more[0]!.close();
        const until = Date.now() + 2000;
        while ((await count()) > 4 && Date.now() < until)
          await new Promise((resolve) => setTimeout(resolve, 50));
        const again = await openLive(watched, b.cookie);
        expect(again.status).toBe(200);
        again.close();
      } finally {
        for (const stream of more) stream.close();
      }
    } finally {
      tabTwo.close();
      reloaded.close();
    }
    const end = Date.now() + 2000;
    while ((await count()) > 0 && Date.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await count()).toBe(0);
  });
  it('refuses a page stream for a collection the app does not have', async () => {
    const stream = await openLive('tasks,nothing-here', b.cookie);
    expect(stream.status).toBe(404);
    stream.close();
    const none = await openLive('', b.cookie);
    expect(none.status).toBe(400);
    none.close();
  });
  it('runs generated interactive React against real persistence in independent browsers', async () => {
    const files = new Map<string, string>([
      [
        'site.json',
        JSON.stringify({
          name: 'Task workspace',
          pages: [
            {
              path: '/',
              file: 'src/pages/Home.tsx',
              title: 'Tasks',
              render: 'app',
              access: 'signed-in',
            },
            {
              path: '/tasks/:id',
              file: 'src/pages/Task.tsx',
              title: 'Task detail',
              render: 'app',
              access: 'signed-in',
            },
          ],
        }),
      ],
      ['theme.json', JSON.stringify(DEFAULT_THEME)],
      ['app/schema.json', JSON.stringify(schema)],
      ['app/auth.json', JSON.stringify(site.definition.auth)],
      [
        'src/Layout.tsx',
        'export default function Layout({children}) {return <main>{children}</main>}',
      ],
      [
        'src/pages/Home.tsx',
        `import {useState} from 'react';import {useAuth,useLiveQuery,useMutation} from '@orngpages/site-kit';export default function Home(){const {user}=useAuth();const {records,loading,error}=useLiveQuery('tasks');const listings=useLiveQuery('listings');useLiveQuery('members');useLiveQuery('hearts');const mutation=useMutation('tasks');const addListing=useMutation('listings');const [title,setTitle]=useState('');if(!user)return <p>Loading account</p>;return <section data-section-id="tasks"><h1>Task workspace</h1><label>Task title<input aria-label="Task title" value={title} onChange={e=>setTitle(e.target.value)}/></label><button onClick={()=>mutation.create({title,ownerId:user.id})}>Add task</button><button onClick={()=>addListing.create({title:'Shared live listing',ownerId:user.id})}>Add listing</button>{loading&&<p>Loading tasks</p>}{error&&<p>{error}</p>}<ul>{records.map(task=><li key={task.id}>{task.title}</li>)}</ul><ul aria-label="Listings">{listings.records.map(listing=><li key={listing.id}>{listing.title}</li>)}</ul></section>}`,
      ],
      [
        'src/pages/Task.tsx',
        `import {useRouteParams} from '@orngpages/site-kit';export default function Task(){const {id}=useRouteParams();return <section data-section-id="task-detail"><h1>Task detail {id}</h1></section>}`,
      ],
    ]);
    const rendered = await renderCodeSite(new SiteBuildService(), {
      files,
      siteUrl: localOrigin,
      publishedAt: new Date(),
      formEndpoint: '/_forms/contact',
      siteSettings: { businessName: 'Task workspace', socials: {} },
      assets: {},
    });
    for (const file of rendered.files)
      renderedFiles.set(file.path, { contentType: file.contentType, body: file.body });
    const browser = await chromium.launch();
    try {
      const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
      for (const [index, context] of contexts.entries()) {
        const email = `browser-${index}@example.com`;
        const start = await context.request.post(`${localOrigin}/_api/v1/auth/request`, {
          headers: { Origin: localOrigin, 'X-Orngpages-App': '1' },
          data: { email },
        });
        expect(start.status()).toBe(200);
        const token = /token=([0-9a-f]+)/.exec(mail.sent.at(-1)!.text)![1]!;
        await context.request.get(`${localOrigin}/_api/v1/auth/verify?token=${token}`);
        await context.route('**/*', (route) =>
          route.request().url().startsWith(localOrigin) ? route.continue() : route.abort(),
        );
      }
      const pages = await Promise.all(contexts.map((c) => c.newPage()));
      const errors: string[] = [];
      pages.forEach((p) => p.on('pageerror', (e) => errors.push(e.message)));
      // The page watches four collections on ONE live stream.
      const streams: string[][] = [[], []];
      pages.forEach((p, index) =>
        p.on('request', (r) => {
          if (r.url().includes('/_api/v1/live')) streams[index]!.push(r.url());
        }),
      );
      await Promise.all(pages.map((p) => p.goto(localOrigin)));
      try {
        await pages[0]!.getByRole('heading', { name: 'Task workspace' }).waitFor({ timeout: 6000 });
      } catch (error) {
        console.log('browser-errors', errors, 'body', await pages[0]!.locator('body').innerText());
        throw error;
      }
      await pages[0]!.getByLabel('Task title').fill('A persistent browser task');
      await pages[0]!.getByRole('button', { name: 'Add task' }).click();
      await pages[0]!.getByText('A persistent browser task', { exact: true }).waitFor();
      await pages[0]!.reload();
      await pages[0]!.getByText('A persistent browser task', { exact: true }).waitFor();
      await pages[1]!.getByRole('heading', { name: 'Task workspace' }).waitFor();
      expect(await pages[1]!.getByText('A persistent browser task', { exact: true }).count()).toBe(
        0,
      );
      // A change one person makes reaches the other's open page without a reload.
      await pages[0]!.getByRole('button', { name: 'Add listing' }).click();
      await pages[1]!
        .getByLabel('Listings')
        .getByText('Shared live listing', { exact: true })
        .first()
        .waitFor({ timeout: 8000 });
      expect(streams[1]).toEqual([`${localOrigin}/_api/v1/live?c=hearts,listings,members,tasks`]);
      // Page one was reloaded once: a stream for each load, never one per collection.
      expect(streams[0]).toHaveLength(2);
      await pages[0]!.goto(`${localOrigin}/tasks/deep-link`);
      await pages[0]!.getByRole('heading', { name: 'Task detail deep-link' }).waitFor();
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      renderedFiles.clear();
    }
  }, 60_000);
  it('builds the repaired Spark app and verifies onboarding, mutual matching and private live chat', async () => {
    const originalSite = site;
    const files = new Map<string, string>();
    const read = async (directory: string, prefix = ''): Promise<void> => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name),
          key = `${prefix}${entry.name}`;
        if (entry.isDirectory()) await read(path, `${key}/`);
        else files.set(key, await readFile(path, 'utf8'));
      }
    };
    await read(join(__dirname, '../fixtures/spark-dating'));
    site = {
      ...site,
      env: 'preview',
      definition: {
        schema: AppSchemaSchema.parse(JSON.parse(files.get('app/schema.json')!)),
        auth: AppAuthSchema.parse(JSON.parse(files.get('app/auth.json')!)),
        actions: AppActionsSchema.parse(JSON.parse(files.get('app/actions.json')!)),
        settings: DEFAULT_APP_SETTINGS,
      },
    };
    const build = await new SiteBuildService().build(files);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
    const rendered = await renderCodeSite(new SiteBuildService(), {
      files,
      siteUrl: localOrigin,
      publishedAt: new Date(),
      formEndpoint: '/_forms/contact',
      siteSettings: { businessName: 'Spark Dating', socials: {} },
      assets: {},
    });
    for (const file of rendered.files) renderedFiles.set(file.path, file);
    const browser = await chromium.launch();
    try {
      const contexts = await Promise.all([
        browser.newContext(),
        browser.newContext(),
        browser.newContext(),
      ]);
      const errors: string[] = [];
      const pages = await Promise.all(contexts.map((c) => c.newPage()));
      pages.forEach((p) => p.on('pageerror', (e) => errors.push(e.message)));
      await pages[0]!.setViewportSize({ width: 375, height: 850 });
      await pages[0]!.goto(localOrigin);
      await pages[0]!.getByRole('heading', { name: 'Make yourself at home.' }).waitFor();
      expect(
        await pages[0]!.evaluate('document.documentElement.scrollWidth <= window.innerWidth'),
      ).toBe(true);
      await pages[0]!.screenshot({ path: '/tmp/spark-dating-welcome.png', fullPage: true });
      for (const [index, context] of contexts.entries()) {
        const response = await context.request.post(`${localOrigin}/_api/v1/auth/request`, {
          headers: { Origin: localOrigin, 'X-Orngpages-App': '1' },
          data: { email: `spark-${index}@example.com` },
        });
        expect(response.status()).toBe(200);
        const token = /token=([0-9a-f]+)/.exec(mail.sent.at(-1)!.text)![1]!;
        await context.request.get(`${localOrigin}/_api/v1/auth/verify?token=${token}`);
      }
      for (const [index, name] of ['Mia', 'Ben'].entries()) {
        const page = pages[index]!;
        await page.goto(localOrigin);
        await page.getByLabel('Name', { exact: true }).fill(name);
        await page.getByLabel('City', { exact: true }).fill('Lahore');
        await page.getByLabel('Coffee', { exact: true }).check();
        const [savedProfile] = await Promise.all([
          page.waitForResponse(
            (response) =>
              response.url().endsWith('/collections/profiles') &&
              response.request().method() === 'POST',
          ),
          page.getByRole('button', { name: 'Save profile', exact: true }).click(),
        ]);
        expect(await savedProfile.json()).toMatchObject({ name });
        try {
          await page.getByRole('heading', { name: /Someone worth/ }).waitFor({ timeout: 7000 });
        } catch (error) {
          console.log('Profile page:', await page.locator('body').innerText());
          throw error;
        }
      }
      await pages[0]!.getByRole('button', { name: 'My profile', exact: true }).click();
      const [updatedPhoto] = await Promise.all([
        pages[0]!.waitForResponse(
          (response) =>
            response.url().includes('/collections/profiles/') &&
            response.request().method() === 'PATCH',
        ),
        pages[0]!.getByLabel('Profile photo', { exact: true }).setInputFiles({
          name: 'avatar.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
            'base64',
          ),
        }),
      ]);
      expect(updatedPhoto.status()).toBe(200);
      const photoUrl = (await updatedPhoto.json()).photo as string;
      expect(photoUrl).toMatch(/^\/_api\/v1\/files\//);
      expect((await contexts[1].request.get(`${localOrigin}${photoUrl}`)).status()).toBe(200);
      const unsigned = await browser.newContext();
      expect((await unsigned.request.get(`${localOrigin}${photoUrl}`)).status()).toBe(404);
      await unsigned.close();
      await pages[0]!.getByRole('button', { name: 'Discover', exact: true }).click();
      await pages[0]!.getByRole('button', { name: 'Like Ben', exact: true }).click();
      await pages[1]!.getByRole('button', { name: 'Like Mia', exact: true }).click();
      for (const [index, otherName] of ['Ben', 'Mia'].entries()) {
        await pages[index]!.getByRole('button', { name: /^Matches/ }).click();
        await pages[index]!.getByRole('button', {
          name: new RegExp(`${otherName} Start a conversation`),
        }).click();
      }
      await pages[0]!.getByLabel('Message', { exact: true }).fill('Hello from Mia');
      const [sendResponse] = await Promise.all([
        pages[0]!.waitForResponse((response) => response.url().endsWith('/actions/sendMessage')),
        pages[0]!.getByRole('button', { name: 'Send', exact: true }).click(),
      ]);
      expect(await sendResponse.json()).toMatchObject({ result: { body: 'Hello from Mia' } });
      const recipientRead = await contexts[1].request.post(
        `${localOrigin}/_api/v1/collections/messages/query`,
        {
          headers: { Origin: localOrigin, 'X-Orngpages-App': '1' },
          data: {},
        },
      );
      expect((await recipientRead.json()).records).toEqual(
        expect.arrayContaining([expect.objectContaining({ body: 'Hello from Mia' })]),
      );
      try {
        await pages[1]!.getByText('Hello from Mia', { exact: true }).waitFor({ timeout: 7000 });
      } catch (error) {
        console.log(
          'Recipient page:',
          await pages[1]!.locator('body').innerText(),
          'browser errors:',
          errors,
        );
        throw error;
      }
      await pages[1]!.reload();
      await pages[1]!.getByRole('button', { name: /^Matches/ }).click();
      await pages[1]!.getByRole('button', { name: /Mia Start a conversation/ }).click();
      await pages[1]!.getByText('Hello from Mia', { exact: true }).waitFor();
      const privateMessages = await contexts[2].request.post(
        `${localOrigin}/_api/v1/collections/messages/query`,
        {
          headers: { Origin: localOrigin, 'X-Orngpages-App': '1' },
          data: {},
        },
      );
      expect((await privateMessages.json()).records).toEqual([]);
      await pages[0]!.setViewportSize({ width: 1440, height: 1000 });
      await pages[0]!.screenshot({ path: '/tmp/spark-dating-conversation.png', fullPage: true });
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      renderedFiles.clear();
      site = originalSite;
    }
  }, 60_000);

  it('restricts uploaded files and revokes account sessions', async () => {
    const file = await api('post', '/files', a.cookie)
      .send({
        name: 'note.txt',
        type: 'text/plain',
        base64: Buffer.from('Private attachment').toString('base64'),
      })
      .expect(201);
    expect((await api('get', `/files/${file.body.id}`, a.cookie).expect(200)).text).toBe(
      'Private attachment',
    );
    await api('get', `/files/${file.body.id}`, b.cookie).expect(403);
    await api('delete', '/auth/account', b.cookie).expect(200);
    expect((await api('get', '/auth/me', b.cookie)).body.user).toBeNull();
  });
});
