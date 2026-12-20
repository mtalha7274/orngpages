import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ENTITIES, UserEntity, UserIdentityEntity } from '../../src/database/entities';
import { GOOGLE_TOKEN_URL } from '../../src/auth/google/google-oidc';
import { SignupChecks } from '../../src/edition/ports';
import { HOSTED_TESTS } from '../edition';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** ANALYTICS-SEO-PLAN AS7.2: Sign in with Google against a stubbed Google token endpoint. */
describe('Sign in with Google', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const realFetch = globalThis.fetch;
  /** What the stubbed Google says about the next sign-in. */
  let google: { sub: string; email: string; email_verified?: boolean; auth_time?: number };

  beforeAll(async () => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'test-secret';
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    testApp.mail.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** Starts at our API, "signs in" at Google, and follows the callback. Returns the callback's response. */
  async function signInWithGoogle(
    agent: ReturnType<typeof request.agent>,
    start: { intent?: string; path?: string; token?: string; query?: string } = {},
  ) {
    const started = start.token
      ? await agent
          .post('/api/v1/auth/google/reauth')
          .set('Authorization', `Bearer ${start.token}`)
          .expect(200)
      : await agent
          .get(
            `/api/v1/auth/google/start?intent=${start.intent ?? 'login'}&next=/projects${start.query ?? ''}`,
          )
          .expect(302);
    const location = new URL(
      start.token ? (started.body.url as string) : started.headers.location!,
    );
    expect(location.origin).toBe('https://accounts.google.com');
    const nonce = location.searchParams.get('nonce')!;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url !== GOOGLE_TOKEN_URL) return realFetch(input, init);
      const claims = {
        iss: 'https://accounts.google.com',
        aud: 'test-client',
        exp: Math.floor(Date.now() / 1000) + 600,
        nonce,
        name: 'Ana Silva',
        email_verified: true,
        ...google,
      };
      return new Response(
        JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(claims)}.sig` }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    });
    return agent
      .get(`/api/v1/auth/google/callback?code=c-1&state=${location.searchParams.get('state')}`)
      .expect(302);
  }

  const userByEmail = (email: string) =>
    dataSource.getRepository(UserEntity).findOneByOrFail({ emailNormalized: email });

  it("hands a Google sign-up's source to the sign-up hook, and only a sign-up's", async () => {
    const afterSignup = vi.spyOn(testApp.app.get(SignupChecks), 'afterSignup');
    google = { sub: 'g-tagged', email: 'tagged@gmail.com' };
    await signInWithGoogle(request.agent(testApp.app.getHttpServer()), {
      intent: 'signup',
      query: '&utm_source=newsletter&utm_campaign=launch&ref=news.example.com&email=x',
    });
    expect(afterSignup).toHaveBeenLastCalledWith(
      expect.any(String),
      'tagged@gmail.com',
      expect.anything(),
      { utm_source: 'newsletter', utm_campaign: 'launch', referrer_domain: 'news.example.com' },
    );
    // A log-in that makes an account (no account yet) carries none.
    google = { sub: 'g-login', email: 'login@gmail.com' };
    await signInWithGoogle(request.agent(testApp.app.getHttpServer()), {
      query: '&utm_source=newsletter',
    });
    expect(afterSignup).toHaveBeenLastCalledWith(
      expect.any(String),
      'login@gmail.com',
      expect.anything(),
      undefined,
    );
  });

  it('creates a verified account with no password, signs in, and gives welcome credits once', async () => {
    google = { sub: 'g-new', email: 'ana@gmail.com' };
    const agent = request.agent(testApp.app.getHttpServer());
    const callback = await signInWithGoogle(agent, { intent: 'signup' });
    expect(callback.headers.location).toMatch(/\/auth\/google\/done\?new=1&next=%2Fprojects$/);
    const session = await agent.post('/api/v1/auth/refresh').expect(201);
    expect(session.body.user).toMatchObject({ email: 'ana@gmail.com', hasPassword: false });
    const user = await userByEmail('ana@gmail.com');
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).not.toBeNull();
    // Welcome credits are the hosted product's (OPEN-SOURCE-PLAN OS3.7.3): the core alone gives none.
    expect(user.welcomeCreditsAt !== null).toBe(HOSTED_TESTS);

    // The same Google account again: the same account, not a new one.
    const again = await signInWithGoogle(request.agent(testApp.app.getHttpServer()));
    expect(again.headers.location).toMatch(/\/auth\/google\/done\?next=%2Fprojects$/);
    expect(await dataSource.getRepository(UserIdentityEntity).countBy({ subject: 'g-new' })).toBe(
      1,
    );

    // A Google-only account can't log in with a password (and isn't told why, so nobody learns it exists).
    await request(testApp.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'ana@gmail.com', password: 'anything-at-all' })
      .expect(401);
  });

  it('links Google to a verified account and emails the owner', async () => {
    await signUpVerified(testApp, 'owner@example.com');
    testApp.mail.clear();
    google = { sub: 'g-owner', email: 'owner@example.com' };
    const callback = await signInWithGoogle(request.agent(testApp.app.getHttpServer()));
    expect(callback.headers.location).not.toContain('new=1');
    expect(testApp.mail.sent.map((mail) => mail.subject)).toContainEqual(
      expect.stringContaining('Google sign-in was added'),
    );
    const user = await userByEmail('owner@example.com');
    expect(user.passwordHash).not.toBeNull();
  });

  it('takes over an unverified sign-up: the password goes and its sessions end', async () => {
    await request(testApp.app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({ email: 'never-opened@example.com', password: 'correcthorsebattery' })
      .expect(201);
    google = { sub: 'g-takeover', email: 'never-opened@example.com' };
    const callback = await signInWithGoogle(request.agent(testApp.app.getHttpServer()));
    expect(callback.headers.location).toContain('new=1');
    const user = await userByEmail('never-opened@example.com');
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).not.toBeNull();
  });

  it('refuses a suspended account, an unverified Google email and a replayed callback', async () => {
    await signUpVerified(testApp, 'banned@example.com');
    await dataSource
      .getRepository(UserEntity)
      .update({ emailNormalized: 'banned@example.com' }, { suspendedAt: new Date() });
    google = { sub: 'g-banned', email: 'banned@example.com' };
    expect(
      (await signInWithGoogle(request.agent(testApp.app.getHttpServer()))).headers.location,
    ).toMatch(/\/login\?google=suspended$/);

    google = { sub: 'g-unverified', email: 'shady@example.com', email_verified: false };
    expect(
      (await signInWithGoogle(request.agent(testApp.app.getHttpServer()))).headers.location,
    ).toMatch(/\/login\?google=unverified$/);

    const replay = await request(testApp.app.getHttpServer())
      .get('/api/v1/auth/google/callback?code=c-1&state=not-a-real-state')
      .expect(302);
    expect(replay.headers.location).toMatch(/\/login\?google=expired$/);
  });

  it('deletes a Google-only account after a fresh Google sign-in', async () => {
    google = { sub: 'g-leaving', email: 'leaving@gmail.com' };
    const agent = request.agent(testApp.app.getHttpServer());
    await signInWithGoogle(agent, { intent: 'signup' });
    const { accessToken } = (await agent.post('/api/v1/auth/refresh').expect(201)).body as {
      accessToken: string;
    };
    const auth = `Bearer ${accessToken}`;
    // Without the fresh sign-in, it's refused.
    await agent
      .delete('/api/v1/me')
      .set('Authorization', auth)
      .send({ confirm: 'DELETE', googleReauth: true })
      .expect(403);

    google = {
      sub: 'g-leaving',
      email: 'leaving@gmail.com',
      auth_time: Math.floor(Date.now() / 1000),
    };
    const back = await signInWithGoogle(agent, { token: accessToken });
    expect(back.headers.location).toMatch(/\/account\?delete=1$/);
    await agent
      .delete('/api/v1/me')
      .set('Authorization', auth)
      .send({ confirm: 'DELETE', googleReauth: true })
      .expect(204);
    expect(
      await dataSource.getRepository(UserEntity).countBy({ emailNormalized: 'leaving@gmail.com' }),
    ).toBe(0);
  });
});
