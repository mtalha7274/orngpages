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
import { AppDbService } from '../../src/apps/app-db.service';
import { SUPABASE_API } from '../../src/integrations/supabase/supabase-api';
import { SupabaseBackendService } from '../../src/integrations/supabase/supabase-backend.service';
import { FakeSupabase } from '../../src/integrations/supabase/fake-supabase.test-helper';
import { SupabaseConnectionsService } from '../../src/integrations/supabase/supabase-connections.service';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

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
