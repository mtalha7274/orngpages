import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ENTITIES } from '../../src/database/entities';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const PASSWORD = 'correcthorsebattery';
const SETUP_CODE = 'ab12-cd34-ef56';
const ENV = {
  SETUP_CODE,
  SINGLE_OWNER: 'true',
  BILLING_ENABLED: 'false',
  CREDITS_ENFORCED: 'false',
  ADMIN_JWT_SECRET: 'single-owner-test-secret-0123456789abcdef',
};

/** OPEN-SOURCE-PLAN OS1.1 to OS1.3: a self-hosted install (the core alone) for one owner, who is also its admin. */
describe('single-owner install', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const previous: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const [key, value] of Object.entries(ENV)) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }
    testApp = await createTestApp({ edition: 'self-hosted' });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    testApp.mail.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const http = () => request(testApp.app.getHttpServer());
  const status = async () =>
    (await http().get('/api/v1/platform/status').expect(200)).body as {
      singleOwner: boolean;
      signupOpen: boolean;
      setupCode?: boolean;
    };
  const signup = (email: string, setupCode: string | undefined = SETUP_CODE) =>
    http().post('/api/v1/auth/signup').send({ email, password: PASSWORD, setupCode });
  const owners = async () => {
    const rows: { count: number }[] = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM users`,
    );
    return rows[0]?.count;
  };

  it('takes one owner, verified without an email, then closes sign-up', async () => {
    expect(await status()).toMatchObject({ singleOwner: true, signupOpen: true });

    await signup('owner@example.com').expect(201);
    // No email needed: the owner signs in straight away.
    expect(testApp.mail.sent.filter((mail) => mail.subject === 'Verify your email')).toHaveLength(
      0,
    );
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'owner@example.com', password: PASSWORD })
      .expect(201);

    expect((await status()).signupOpen).toBe(false);
    const refused = await signup('someone-else@example.com').expect(403);
    expect(refused.body.error.code).toBe('SIGNUP_CLOSED');
    // The owner's own address is refused the same way (it doesn't say the address has an account).
    expect((await signup('owner@example.com').expect(403)).body.error.code).toBe('SIGNUP_CLOSED');
    expect(await owners()).toBe(1);
  });

  it("needs the install's setup code for the owner's sign-up, then no longer asks (OS2.4)", async () => {
    expect((await status()).setupCode).toBe(true);
    const refused = await Promise.all(
      ['', 'wrong-code-0000'].map((code) => signup('owner@example.com', code).expect(403)),
    );
    expect(refused.map((response) => response.body.error.code)).toEqual([
      'SETUP_CODE_INVALID',
      'SETUP_CODE_INVALID',
    ]);
    expect(await owners()).toBe(0);
    // Without case, spaces or dashes, as people retype it.
    await signup('owner@example.com', ' AB12CD34EF56 ').expect(201);
    expect(await status()).toMatchObject({ signupOpen: false, setupCode: false });
    // Once the owner exists, a code changes nothing: sign-up is closed.
    expect((await signup('other@example.com').expect(403)).body.error.code).toBe('SIGNUP_CLOSED');
  });

  it('makes exactly one owner from sign-ups at the same moment', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) => signup(`racer${index}@example.com`)),
    );
    expect(results.filter((result) => result.status === 201)).toHaveLength(1);
    expect(results.filter((result) => result.status === 403)).toHaveLength(4);
    expect(await owners()).toBe(1);
  });

  it('signs the owner in to the admin with their own email and password', async () => {
    await signup('owner@example.com').expect(201);
    const admin = request.agent(testApp.app.getHttpServer());
    await admin
      .post('/api/v1/admin/login')
      .send({ email: 'owner@example.com', password: 'wrong-password-here' })
      .expect(401);
    await admin
      .post('/api/v1/admin/login')
      .send({ email: 'OWNER@example.com', password: PASSWORD })
      .expect(200);
    const me = await admin.get('/api/v1/admin/me').set('x-admin-request', '1').expect(200);
    expect(me.body.email).toBe('owner@example.com');
    // The team's fixed login (ADMIN_EMAIL) is not a way in here.
    if (process.env.ADMIN_EMAIL) {
      await http()
        .post('/api/v1/admin/login')
        .send({ email: process.env.ADMIN_EMAIL, password: PASSWORD })
        .expect(401);
    }
  });

  it('gives the owner the core admin only: no hosted pages or features', async () => {
    await signup('owner@example.com').expect(201);
    const admin = request.agent(testApp.app.getHttpServer());
    await admin
      .post('/api/v1/admin/login')
      .send({ email: 'owner@example.com', password: PASSWORD })
      .expect(200);
    const get = (path: string) => admin.get(`/api/v1/admin/${path}`).set('x-admin-request', '1');
    await get('ai-settings').expect(200);
    await get('system').expect(200);
    const hosted: [string, number][] = [];
    for (const path of [
      'overview',
      'ledger',
      'users',
      'projects',
      'engagement/report',
      'held-sites',
      'templates',
    ]) {
      // eslint-disable-next-line no-await-in-loop -- one signed-in agent, one request at a time
      hosted.push([path, (await get(path)).status]);
    }
    expect(hosted).toEqual(hosted.map(([path]) => [path, 404]));
    const features = (await get('features').expect(200)).body as { id: string }[];
    expect(features.map((feature) => feature.id)).toEqual(['builderChat', 'mcp', 'supabase']);
  });

  it('has no hosted routes: billing, credits, OrngBot, templates', async () => {
    // Hosted, these answer 401 or 200 (they exist); the core alone doesn't have them.
    const statuses: [string, number][] = [];
    for (const path of [
      '/api/v1/billing/subscription',
      '/api/v1/billing/usage',
      '/api/v1/assistant/models',
      '/api/v1/templates',
    ]) {
      // eslint-disable-next-line no-await-in-loop -- a handful of requests, one at a time
      statuses.push([path, (await http().get(path)).status]);
    }
    expect(statuses).toEqual(statuses.map(([path]) => [path, 404]));
  });

  it('has no plan limits: no project cap, no records, users or email limits (OS1.4)', async () => {
    await signup('owner@example.com').expect(201);
    const { accessToken } = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'owner@example.com', password: PASSWORD })
        .expect(201)
    ).body as { accessToken: string };
    const auth = { Authorization: `Bearer ${accessToken}` };

    const project = (
      await http().post('/api/v1/projects').set(auth).send({ name: 'Bakery' }).expect(201)
    ).body as { id: string };
    const overview = (await http().get('/api/v1/projects').set(auth).expect(200)).body as {
      maxProjects?: number;
    };
    expect(overview.maxProjects).toBeUndefined();

    const usage = (
      await http().get(`/api/v1/projects/${project.id}/app/usage?env=live`).set(auth).expect(200)
    ).body as Record<string, { limit: number | null } | null>;
    expect(usage.records?.limit).toBeNull();
    expect(usage.accounts?.limit).toBeNull();
    expect(usage.storage?.limit).toBeNull();
    expect(usage.emails?.limit).toBeNull();
  });

  it('has the Keys page API, and says whether Google sign-in is set up (OS2.2.2, OS2.2.3)', async () => {
    expect(typeof (await http().get('/api/v1/platform/status').expect(200)).body.googleSignIn).toBe(
      'boolean',
    );
    await signup('owner@example.com').expect(201);
    const { accessToken } = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'owner@example.com', password: PASSWORD })
        .expect(201)
    ).body as { accessToken: string };
    const keys = (
      await http()
        .get('/api/v1/install/keys')
        .set({ Authorization: `Bearer ${accessToken}` })
        .expect(200)
    ).body as { services: { id: string }[] };
    expect(keys.services.map((service) => service.id)).toEqual([
      'ai',
      'email',
      'photos',
      'google',
      'github',
      'supabase',
    ]);
  });
});
