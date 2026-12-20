import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { ENTITIES } from '../../src/database/entities';
import { SignupChecks } from '../../src/edition/ports';
import { signUpVerified, verificationToken } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

describe('auth', () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    // Defends against leftover Redis state (e.g. throttle counters) from a previous test file.
    await resetState(dataSource);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    testApp.mail.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('signs up, verifies (which signs in), refreshes with the cookie jar, and logs out', async () => {
    const agent = request.agent(testApp.app.getHttpServer());

    const { response: signup } = await signUpVerified(testApp, 'owner@example.com', agent);
    expect(signup.body.user.email).toBe('owner@example.com');
    expect(signup.body.user.emailVerifiedAt).not.toBeNull();
    const firstRefreshCookie = signup.headers['set-cookie']![0] as string;

    // The agent carries the httpOnly refresh cookie automatically. The access token can legitimately be
    // byte-identical to the one from signup (same sub/sid, and `iat` only has second-level granularity) —
    // what rotation actually guarantees is a *new refresh token*, so that's what's worth asserting on.
    const refreshed = await agent.post('/api/v1/auth/refresh').expect(201);
    expect(refreshed.headers['set-cookie']![0] as string).not.toBe(firstRefreshCookie);

    await agent
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.email).toBe('owner@example.com'));

    await agent.post('/api/v1/auth/logout').expect(204);
    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('hands the sign-up hook where the visitor came from, and drops a malformed source', async () => {
    const afterSignup = vi.spyOn(testApp.app.get(SignupChecks), 'afterSignup');
    const server = testApp.app.getHttpServer();
    await request(server)
      .post('/api/v1/auth/signup')
      .send({
        email: 'tagged@example.com',
        password: 'correcthorsebattery',
        source: { utm_source: 'newsletter', referrer_domain: 'news.example.com' },
      })
      .expect(201);
    expect(afterSignup).toHaveBeenLastCalledWith(
      expect.any(String),
      'tagged@example.com',
      expect.anything(),
      { utm_source: 'newsletter', referrer_domain: 'news.example.com' },
    );
    await request(server)
      .post('/api/v1/auth/signup')
      .send({
        email: 'odd@example.com',
        password: 'correcthorsebattery',
        source: { utm_source: 'x'.repeat(500) },
      })
      .expect(201);
    expect(afterSignup).toHaveBeenLastCalledWith(
      expect.any(String),
      'odd@example.com',
      expect.anything(),
      undefined,
    );
  });

  it('keeps unverified accounts out and hands back the saved prompt on verification', async () => {
    const server = testApp.app.getHttpServer();
    const signup = await request(server)
      .post('/api/v1/auth/signup')
      .send({ email: 'new@example.com', password: 'correcthorsebattery', prompt: 'A pool cleaner' })
      .expect(201);
    expect(signup.body).toEqual({ email: 'new@example.com' });
    // No session: only the signup claim (R5.1), which `refresh` trades for one once the email is verified.
    const cookies = signup.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^orngpages_signup=/);

    await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'new@example.com', password: 'correcthorsebattery' })
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('EMAIL_NOT_VERIFIED'));

    const verified = await request(server)
      .post('/api/v1/auth/verify-email')
      .send({ token: verificationToken(testApp, 'new@example.com') })
      .expect(200);
    expect(verified.body.pendingPrompt).toBe('A pool cleaner');

    await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'new@example.com', password: 'correcthorsebattery' })
      .expect(201);
  });

  it('sends a verification email on signup and a reset email on forgot-password (InMemoryMailTransport)', async () => {
    const agent = request.agent(testApp.app.getHttpServer());
    await agent
      .post('/api/v1/auth/signup')
      .send({ email: 'reset-me@example.com', password: 'correcthorsebattery' })
      .expect(201);
    expect(testApp.mail.sent).toHaveLength(1);
    expect(testApp.mail.sent[0]!.subject).toBe('Verify your email');

    await agent
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'reset-me@example.com' })
      .expect(204);
    expect(testApp.mail.sent).toHaveLength(2);
    const resetEmail = testApp.mail.sent[1]!;
    expect(resetEmail.subject).toBe('Reset your password');

    const token = new URL(resetEmail.html.match(/href="([^"]+)"/)![1]!).searchParams.get('token')!;
    await request(testApp.app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'a-brand-new-password' })
      .expect(204);
    expect(testApp.mail.sent).toHaveLength(3);
    expect(testApp.mail.sent[2]!.subject).toBe('Your password was changed');

    const verifyToken = verificationToken(testApp, 'reset-me@example.com');
    await request(testApp.app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token: verifyToken })
      .expect(200);

    // Old password no longer works, new one does.
    await request(testApp.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'reset-me@example.com', password: 'correcthorsebattery' })
      .expect(401);
    await request(testApp.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'reset-me@example.com', password: 'a-brand-new-password' })
      .expect(201);
  });

  it('throttles login and returns Retry-After once the per-IP limit is hit', async () => {
    const server = testApp.app.getHttpServer();
    let last: request.Response | undefined;
    for (let i = 0; i < 11; i += 1) {
      // eslint-disable-next-line no-await-in-loop -- each request must land before the next to hit the limit deterministically
      last = await request(server)
        .post('/api/v1/auth/login')
        .send({ email: `throttle-${i}@example.com`, password: 'wrong' });
    }
    expect(last!.status).toBe(429);
    expect(last!.headers['retry-after']).toBeDefined();
  });
});
