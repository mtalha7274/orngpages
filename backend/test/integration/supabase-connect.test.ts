import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ENTITIES,
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
  UserEntity,
} from '../../src/database/entities';
import { backendOf } from '@repo/shared/backend';
import { CodeStoreService, type FileEdit } from '../../src/code/code-store.service';
import { AppDbService } from '../../src/apps/app-db.service';
import { SUPABASE_API } from '../../src/integrations/supabase/supabase-api';
import { SupabaseBackendService } from '../../src/integrations/supabase/supabase-backend.service';
import { FakeSupabase } from '../../src/integrations/supabase/fake-supabase.test-helper';
import { SupabaseConnectionsService } from '../../src/integrations/supabase/supabase-connections.service';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

const write = (path: string, content: string): FileEdit => ({ kind: 'write', path, content });

/**
 * EXTERNAL-BACKEND-PLAN EB2: an owner connects their Supabase, against the real api, Postgres and Redis; Supabase is
 * `FakeSupabase` at the HTTP layer.
 */
describe('Supabase: connecting (EB2)', () => {
  let testApp: TestApp;
  let db: DataSource;
  let fake: FakeSupabase;
  let token: string;
  let project: ProjectEntity;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    const app = new FakeSupabase();
    testApp = await createTestApp({
      env: {
        SUPABASE_BACKEND_ENABLED: 'true',
        SUPABASE_OAUTH_CLIENT_ID: app.clientId,
        SUPABASE_OAUTH_CLIENT_SECRET: app.clientSecret,
      },
    });
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
  });

  beforeEach(async () => {
    fake = new FakeSupabase();
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      new URL(input instanceof Request ? input.url : input).origin === SUPABASE_API
        ? fake.fetch(input, init)
        : realFetch(input, init),
    );
    ({ token, project } = await owner('owner@example.com'));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await resetState(db);
  });

  afterAll(async () => {
    await db.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** An account with the feature, and one project. */
  async function owner(email: string) {
    const { accessToken } = await signUpVerified(testApp, email);
    await db.getRepository(UserEntity).update({ email }, { features: ['supabase'] });
    const created = await api(accessToken).post('/projects').send({ name: 'Pool bookings' });
    const row = await db.getRepository(ProjectEntity).findOneByOrFail({
      id: (created.body.id ?? created.body.project?.id) as string,
    });
    return { token: accessToken, project: row };
  }

  function api(bearer = token) {
    const server = testApp.app.getHttpServer();
    const send = (method: 'get' | 'post' | 'delete') => (path: string) =>
      request(server)[method](`/api/v1${path}`).set('Authorization', `Bearer ${bearer}`);
    return { get: send('get'), post: send('post'), delete: send('delete') };
  }

  const base = () => `/projects/${project.id}/backend`;

  async function approve(): Promise<string> {
    const { body } = await api().post(`${base()}/connect`).send({}).expect(200);
    const back = fake.approve(body.url as string);
    const done = await api().post('/integrations/supabase/callback').send(back).expect(200);
    expect(done.body).toEqual({
      projectId: project.id,
      returnTo: 'dashboard',
      outcome: 'connected',
    });
    const { body: state } = await api().get(base()).expect(200);
    return state.connections[0].id as string;
  }

  /** Due again, as if a minute had passed. */
  const due = () => db.query(`UPDATE project_backends SET "lastCheckedAt" = NULL`);

  it('approves, makes a new project, and is ready once its services are up', async () => {
    // Our own Database was turned on before, and never given a table.
    await db
      .getRepository(ProjectEntity)
      .update({ id: project.id }, { capabilities: ['database'] });
    const connectionId = await approve();
    const { body: options } = await api()
      .get(`${base()}/options?connectionId=${connectionId}`)
      .expect(200);
    expect(options).toMatchObject({ organizationName: 'Pool Pros', freePlan: true, projects: [] });
    // A region that's full isn't offered.
    expect(options.regions.map((region: { id: string }) => region.id)).toEqual([
      'group:americas',
      'group:emea',
      'eu-central-1',
    ]);

    const chosen = await api()
      .post(base())
      .send({ mode: 'new', connectionId, name: 'Pool bookings', region: 'eu-central-1' })
      .expect(200);
    expect(chosen.body.backend).toMatchObject({
      status: 'starting',
      regionLabel: 'Frankfurt, Germany',
    });
    const made = fake.calls.find((call) => call.method === 'POST' && call.path === '/v1/projects')!;
    expect(made.body).toMatchObject({ data_api_revoke_default_privileges: true });

    const supabase = [...fake.projects.values()][0]!;
    supabase.status = 'ACTIVE_HEALTHY';
    await due();
    // Up, but its sign-in service isn't yet.
    expect((await api().get(base())).body.backend.status).toBe('starting');
    supabase.healthy = true;
    await due();
    const { body } = await api().get(base()).expect(200);
    expect(body.backend).toMatchObject({ status: 'ready', freePlan: true, ref: supabase.ref });

    const row = await db.getRepository(ProjectBackendEntity).findOneByOrFail({});
    expect(row.publishableKey).toBe(supabase.keys[0]!.api_key);
    // Our own Database, on but without a table, went: Supabase is the database now. The Secrets page came.
    const { capabilities } = await db
      .getRepository(ProjectEntity)
      .findOneByOrFail({ id: row.projectId });
    expect(capabilities).not.toContain('database');
    expect(capabilities).toContain('secrets');
    // The database password is nowhere, and no answer to the browser holds a key or a token.
    const password = (made.body as { db_pass: string }).db_pass;
    expect(JSON.stringify(row)).not.toContain(password);
    expect(JSON.stringify(body)).not.toMatch(/sbp_oauth|refresh_|sb_publishable/);
  });

  it('keeps tokens sealed, and refreshes them once however many ask', async () => {
    const connectionId = await approve();
    const connection = await db.getRepository(SupabaseConnectionEntity).findOneByOrFail({});
    expect(connection.ciphertext.toString('utf8')).not.toContain('sbp_oauth');
    fake.expireAccess();
    const connections = testApp.app.get(SupabaseConnectionsService, { strict: false });
    await Promise.all(
      Array.from({ length: 6 }, () =>
        connections.use(connectionId, (supabase) => supabase.projects()),
      ),
    );
    // One for the code, one refresh.
    expect(fake.count('POST', '/v1/oauth/token')).toBe(2);
  });

  it('changes nothing when the owner says no on Supabase, and a link works once', async () => {
    const { body } = await api().post(`${base()}/connect`).send({ returnTo: 'ai' }).expect(200);
    const { state } = fake.approve(body.url as string);
    const cancelled = await api()
      .post('/integrations/supabase/callback')
      .send({ state, error: 'access_denied' })
      .expect(200);
    expect(cancelled.body).toEqual({
      projectId: project.id,
      returnTo: 'ai',
      outcome: 'cancelled',
    });
    expect((await api().get(base())).body.connections).toEqual([]);
    const again = await api().post('/integrations/supabase/callback').send({ state, code: 'x' });
    expect(again.status).toBe(400);
    expect(again.body.code ?? again.body.error?.code).toBe('BACKEND_CONNECT_EXPIRED');
  });

  it('connects the account before it has a project; a project then finds the approval (EB6.8)', async () => {
    const account = '/integrations/supabase';
    expect((await api().get(account).expect(200)).body).toEqual({
      available: true,
      connections: [],
    });
    const { body } = await api().post(`${account}/connect`).expect(200);
    const stranger = await owner('stranger@example.com');
    const back = fake.approve(body.url as string);
    const done = await api().post(`${account}/callback`).send(back).expect(200);
    expect(done.body).toEqual({ projectId: null, returnTo: 'onboarding', outcome: 'connected' });

    const { body: after } = await api().get(account).expect(200);
    expect(after.connections).toHaveLength(1);
    expect((await api().get(base()).expect(200)).body).toMatchObject({
      connections: after.connections,
      backend: null,
    });
    expect((await api(stranger.token).get(account).expect(200)).body.connections).toEqual([]);

    // Without the feature there is nothing to see or start.
    await db.getRepository(UserEntity).update({ email: 'owner@example.com' }, { features: [] });
    expect((await api().get(account).expect(200)).body).toEqual({
      available: false,
      connections: [],
    });
    expect((await api().post(`${account}/connect`)).status).toBeGreaterThanOrEqual(400);
  });

  it("doesn't let another account finish or see someone's connect", async () => {
    const stranger = await owner('stranger@example.com');
    const { body } = await api().post(`${base()}/connect`).send({}).expect(200);
    const back = fake.approve(body.url as string);
    await api(stranger.token).post('/integrations/supabase/callback').send(back).expect(400);
    expect(await db.getRepository(SupabaseConnectionEntity).count()).toBe(0);

    const connectionId = await approve();
    const theirs = `/projects/${stranger.project.id}/backend`;
    await api(stranger.token).get(base()).expect(404);
    await api(stranger.token).get(`${theirs}/options?connectionId=${connectionId}`).expect(404);
    await api(stranger.token)
      .post(theirs)
      .send({ mode: 'new', connectionId, name: 'Theirs', region: 'eu-central-1' })
      .expect(404);
  });

  it('says our app on Supabase lacks a permission, never that it is the owner’s role (2026-12-23)', async () => {
    const all = fake.scope;
    fake.scope = all.replace('projects:read projects:write ', '');
    const { body } = await api().post(`${base()}/connect`).send({}).expect(200);
    const back = fake.approve(body.url as string);
    const refused = await api().post('/integrations/supabase/callback').send(back).expect(409);
    expect(JSON.stringify(refused.body)).toContain('BACKEND_RECONNECT');
    expect(JSON.stringify(refused.body)).toContain('(projects:read, projects:write)');
    expect(await db.getRepository(SupabaseConnectionEntity).count()).toBe(0);

    // One connected before the app lost a permission: Supabase refuses the call itself, in these words.
    fake.scope = all;
    const connectionId = await approve();
    // The page asks for a few things at once; it's the list of projects that is refused.
    const answer = fake.fetch.bind(fake);
    vi.spyOn(fake, 'fetch').mockImplementation(async (input, init) =>
      new URL(input instanceof Request ? input.url : input).pathname === '/v1/projects'
        ? Response.json(
            { message: 'OAuth token missing required scopes (projects_read) for GET /v1/projects' },
            { status: 403 },
          )
        : answer(input, init),
    );
    const options = await api().get(`${base()}/options?connectionId=${connectionId}`).expect(409);
    expect(JSON.stringify(options.body)).toContain('BACKEND_RECONNECT');
    expect(JSON.stringify(options.body)).toContain('is missing a permission (projects_read)');
    expect(JSON.stringify(options.body)).not.toContain('Your role');
  });

  it('is off for an account without the feature', async () => {
    await db.getRepository(UserEntity).update({ email: 'owner@example.com' }, { features: [] });
    expect((await api().get(base()).expect(200)).body).toMatchObject({
      available: false,
      connections: [],
      backend: null,
    });
    await api().post(`${base()}/connect`).send({}).expect(404);
  });

  it('uses an existing project, and says which other project already does', async () => {
    const supabase = fake.addProject({ name: 'Shared data' });
    const connectionId = await approve();
    await api()
      .post(base())
      .send({ mode: 'existing', connectionId, ref: supabase.ref })
      .expect(200);
    const second = await api().post('/projects').send({ name: 'Staff' });
    const secondId = (second.body.id ?? second.body.project?.id) as string;
    const { body } = await api()
      .get(`/projects/${secondId}/backend/options?connectionId=${connectionId}`)
      .expect(200);
    expect(body.projects).toEqual([
      {
        ref: supabase.ref,
        name: 'Shared data',
        regionLabel: 'Frankfurt, Germany',
        paused: false,
        usedBy: ['Pool bookings'],
      },
    ]);
    const choose = { mode: 'existing', connectionId, ref: supabase.ref };
    const { body: chosen } = await api().post(`/projects/${secondId}/backend`).send(choose);
    expect(chosen.backend.sharedWith).toEqual([{ id: project.id, name: 'Pool bookings' }]);
    // Not in this organization: not there.
    const other = fake.addProject({ name: 'Other org', organization_slug: 'someone-else' });
    await api().delete(base()).expect(204);
    await api()
      .post(base())
      .send({ ...choose, ref: other.ref })
      .expect(409);
  });

  it('says plainly that the free plan is full', async () => {
    fake.addProject({ name: 'One' });
    fake.addProject({ name: 'Two' });
    const connectionId = await approve();
    const answer = await api()
      .post(base())
      .send({ mode: 'new', connectionId, name: 'Three', region: 'group:emea' })
      .expect(409);
    expect(JSON.stringify(answer.body)).toContain('BACKEND_FREE_LIMIT');
    expect(await db.getRepository(ProjectBackendEntity).count()).toBe(0);
  });

  it('follows a pause, a wake, an outage, a deleted project and an ended approval', async () => {
    const supabase = fake.addProject({ name: 'Bookings' });
    const connectionId = await approve();
    const status = async () => {
      await due();
      return (await api().get(base()).expect(200)).body.backend.status as string;
    };
    await api()
      .post(base())
      .send({ mode: 'existing', connectionId, ref: supabase.ref })
      .expect(200);
    expect(await status()).toBe('ready');

    supabase.status = 'INACTIVE';
    expect(await status()).toBe('paused');
    const woken = await api().post(`${base()}/wake`).expect(200);
    expect(woken.body.backend.status).toBe('starting');
    supabase.status = 'ACTIVE_HEALTHY';
    expect(await status()).toBe('ready');

    fake.down = true;
    expect(await status()).toBe('unreachable');
    fake.down = false;
    expect(await status()).toBe('ready');

    fake.revokeAll();
    expect(await status()).toBe('revoked');
    // Approved again: the same project, nothing to choose.
    await approve();
    expect(await status()).toBe('ready');

    fake.projects.delete(supabase.ref);
    expect(await status()).toBe('gone');
    const next = fake.addProject({ name: 'New one' });
    await api().post(base()).send({ mode: 'existing', connectionId, ref: next.ref }).expect(200);
    expect(await status()).toBe('ready');
  });

  it('gives the approval back with the last project that uses it, and never touches Supabase’s data', async () => {
    const supabase = fake.addProject({ name: 'Bookings' });
    const connectionId = await approve();
    await api()
      .post(base())
      .send({ mode: 'existing', connectionId, ref: supabase.ref })
      .expect(200);
    await api().delete(base()).expect(204);
    expect(fake.liveGrants).toBe(0);
    expect(await db.getRepository(SupabaseConnectionEntity).count()).toBe(0);
    expect(fake.projects.has(supabase.ref)).toBe(true);
    expect(fake.calls.filter((call) => call.method === 'DELETE')).toEqual([]);
  });

  it('a moved project keeps its backend and waits for the new owner’s approval', async () => {
    const supabase = fake.addProject({ name: 'Bookings' });
    const connectionId = await approve();
    await api()
      .post(base())
      .send({ mode: 'existing', connectionId, ref: supabase.ref })
      .expect(200);
    await db.transaction((manager) => SupabaseBackendService.onTransferInTx(manager, project.id));
    const moved = await db.getRepository(ProjectBackendEntity).findOneByOrFail({});
    expect(moved).toMatchObject({ connectionId: null, status: 'revoked', ref: supabase.ref });
    // Approving an organization that can't open it says so and changes nothing.
    supabase.organization_slug = 'someone-else';
    const { body } = await api().post(`${base()}/connect`).send({}).expect(200);
    const refused = await api()
      .post('/integrations/supabase/callback')
      .send(fake.approve(body.url as string))
      .expect(409);
    expect(JSON.stringify(refused.body)).toContain('Bookings');
    supabase.organization_slug = 'pool-pros';
    await approve();
    await due();
    expect((await api().get(base())).body.backend.status).toBe('ready');
  });

  it('gives approvals back when the account is deleted', async () => {
    await approve();
    const user = await db.getRepository(UserEntity).findOneByOrFail({ email: 'owner@example.com' });
    await testApp.app.get(SupabaseBackendService, { strict: false }).releaseAccount(user.id);
    expect(fake.liveGrants).toBe(0);
  });

  // --- The site's files (EB3) ----------------------------------------------------------------------------------------

  const store = () => testApp.app.get(CodeStoreService, { strict: false });
  const edit = (edits: FileEdit[], source: 'OWNER' | 'EXTERNAL' | 'AI' | 'TEMPLATE' = 'EXTERNAL') =>
    store().applyEdits(project.id, project.userId, edits, { source, summary: 'Edited' });
  const TABLES = `export type Database = { public: { Tables: { bookings: { Row: { id: string; name: string }; Insert: { name: string }; Update: { name?: string }; Relationships: [] } }; Views: {}; Functions: {}; Enums: {}; CompositeTypes: {} } };\n`;
  const PAGE = `import { supabase } from '@/lib/supabase';

export default function Bookings() {
  return <button onClick={() => supabase.from('bookings').insert({ name: 'Amal' })}>Book</button>;
}
`;

  /** Connected to a Supabase project that has a table, with an app page that uses it. */
  async function connected() {
    fake.extra.push((call) =>
      call.path.endsWith('/types/typescript') ? Response.json({ types: TABLES }) : null,
    );
    const supabase = fake.addProject({ name: 'Bookings' });
    const connectionId = await approve();
    await api()
      .post(base())
      .send({ mode: 'existing', connectionId, ref: supabase.ref })
      .expect(200);
    await due();
    expect((await api().get(base())).body.backend.status).toBe('ready');
    return supabase;
  }

  /** The page the site's own code reaches Supabase from. */
  async function addPage() {
    const files = await store().readFiles(project.id);
    const site = JSON.parse(files.get('site.json')!) as { pages: object[] };
    site.pages.push({
      path: '/bookings',
      file: 'src/pages/Bookings.tsx',
      title: 'Bookings',
      render: 'app',
    });
    const added = await edit([
      write('src/pages/Bookings.tsx', PAGE),
      write('site.json', JSON.stringify(site, null, 2)),
    ]);
    expect(added).toMatchObject({ ok: true });
    return added as Extract<typeof added, { ok: true }>;
  }

  it('turns the site’s rules to Supabase once it is ready, with its tables’ types', async () => {
    expect(
      await edit([
        write(
          'src/Layout.tsx',
          "import '@supabase/supabase-js';\nexport default ({ children }) => <div>{children}</div>;\n",
        ),
      ]),
    ).toMatchObject({
      ok: false,
    });
    const supabase = await connected();
    const files = await store().readFiles(project.id);
    expect(backendOf(files)).toMatchObject({ ref: supabase.ref });
    expect(files.get('src/lib/supabase.ts')).toContain(`https://${supabase.ref}.supabase.co`);
    expect(files.get('src/lib/database.types.ts')).toContain('bookings');
    const { contentVersion } = await store().head(project.id);
    await due();
    await api().get(base()).expect(200);
    expect((await store().head(project.id)).contentVersion).toBe(contentVersion);
    await addPage();
    // Functions are files of the project; what the platform writes isn't anyone else's to change.
    expect(
      await edit([write('supabase/functions/hello/index.ts', "console.log('hi');\n")]),
    ).toMatchObject({ ok: true });
    for (const edits of [
      [write('src/lib/supabase.ts', 'export {};\n')],
      [write('app/backend.json', '{}')],
      [write('supabase/migrations/20261221120000_x.sql', 'select 1;\n')],
      [write('app/auth.json', '{"version":1}')],
      [{ kind: 'delete' as const, path: 'src/lib/database.types.ts' }],
      [{ kind: 'rename' as const, from: 'app/backend.json', to: 'src/data/backend.json' }],
    ])
      // oxlint-disable-next-line no-await-in-loop -- one save at a time
      expect([edits, await edit(edits)]).toMatchObject([edits, { ok: false, code: 'EDIT_FAILED' }]);
    expect(await edit([write('app/backend.json', '{}')], 'TEMPLATE')).toMatchObject({ ok: false });
  });

  it('undo and going back leave the Supabase side as it is (EB3.5)', async () => {
    await store().ensureCode(project.id);
    const before = (await store().head(project.id)).versionId!;
    const supabase = await connected();
    const connect = (await store().head(project.id)).versionId!;
    expect(await store().revert(project.id, project.userId, connect)).toMatchObject({
      ok: false,
      message: expect.stringContaining('Database changes stay'),
    });
    const page = await addPage();
    expect(await store().revert(project.id, project.userId, page.versionId)).toMatchObject({
      ok: true,
    });
    expect(await store().redo(project.id, project.userId, page.versionId)).toMatchObject({
      ok: true,
    });
    await api().post(`/projects/${project.id}/code/versions/${before}/restore`).expect(201);
    const files = await store().readFiles(project.id);
    expect(files.has('src/pages/Bookings.tsx')).toBe(false);
    expect(backendOf(files)).toMatchObject({ ref: supabase.ref });
    expect(files.get('src/lib/database.types.ts')).toContain('bookings');
  });

  it('takes its files out on disconnect only when no page uses them', async () => {
    await connected();
    await addPage();
    await api().delete(base()).expect(204);
    expect(backendOf(await store().readFiles(project.id))).not.toBeNull();
    await connected();
    await edit([write('src/pages/Bookings.tsx', 'export default () => <p>Soon</p>;\n')]);
    await api().delete(base()).expect(204);
    const files = await store().readFiles(project.id);
    expect([...files.keys()].filter((path) => /supabase|backend|database/.test(path))).toEqual([]);
  });

  it("doesn't switch a project whose visitors already saved data with us (EB0.9)", async () => {
    await testApp.app
      .get(AppDbService, { strict: false })
      .withAppScope(project.id, 'live', (scope) =>
        scope.records.insert({
          id: '01900000-0000-7000-8000-000000000002',
          projectId: scope.projectId,
          env: scope.env,
          collection: 'bookings',
          data: {},
          createdBy: '01900000-0000-7000-8000-000000000001',
        }),
      );
    expect((await api().get(base()).expect(200)).body.blocked).toContain('already saved data');
    const refused = await api().post(`${base()}/connect`).send({}).expect(409);
    expect(JSON.stringify(refused.body)).toContain('BACKEND_BLOCKED');
  });
});
