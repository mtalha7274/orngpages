import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GOOGLE_TOKEN_URL } from '../../src/auth/google/google-oidc';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES, UserEntity, UserIdentityEntity } from '../../src/database/entities';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const PASSWORD = 'correcthorsebattery';
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The value of a cookie in a response's `Set-Cookie`, or null. */
function cookie(response: request.Response, name: string): string | null {
  const all = (response.headers['set-cookie'] ?? []) as unknown as string[];
  const line = all.find((value) => value.startsWith(`${name}=`));
  return line ? line.split(';')[0]!.slice(name.length + 1) || null : null;
}

/**
 * ORNGBOT-AUTH-PLAN BS2.9: OrngBot's own accounts. A request from OrngBot's app (its `Origin`) signs up, verifies,
 * signs in, refreshes and resets OrngBot accounts, with OrngBot's cookie and emails that link back to OrngBot; the
 * same email on OrngPages is another account.
 */
describe('OrngBot accounts (separate sign-in)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let botOrigin: string;
  let pagesOrigin: string;
  const realFetch = globalThis.fetch;
  let google: { sub: string; email: string };

  beforeAll(async () => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'test-secret';
    // A real OrngBot client in `.env.dev` (BS-U1) would win over the test one; empty falls back to the client above.
    process.env.GOOGLE_OAUTH_BOT_CLIENT_ID = '';
    process.env.GOOGLE_OAUTH_BOT_CLIENT_SECRET = '';
    testApp = await createTestApp();
    const config = testApp.app.get(AppConfigService);
    botOrigin = new URL(config.get('assistant').ASSISTANT_APP_URL).origin;
    pagesOrigin = new URL(config.get('core').APP_URL).origin;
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

  const server = () => testApp.app.getHttpServer();
  const accounts = (email: string) =>
    dataSource.getRepository(UserEntity).find({ where: { emailNormalized: email } });

  /** The newest email to `to` with this subject, and its button's link (the last link in it). */
  function mailTo(to: string, subject: string) {
    const mail = testApp.mail.sent.findLast((m) => m.to === to && m.subject === subject);
    expect(mail, `an email "${subject}" to ${to}`).toBeDefined();
    const href = [...mail!.html.matchAll(/href="([^"]+)"/g)].at(-1)?.[1];
    const link = href ? new URL(href) : null;
    return { mail: mail!, link: link!, token: link?.searchParams.get('token') ?? null };
  }

  async function signUp(origin: string, email: string, password = PASSWORD, next?: string) {
    return request(server())
      .post('/api/v1/auth/signup')
      .set('Origin', origin)
      .send({ email, password, ...(next ? { next } : {}) })
      .expect(201);
  }

  async function verify(origin: string, token: string) {
    return request(server())
      .post('/api/v1/auth/verify-email')
      .set('Origin', origin)
      .send({ token });
  }

  it('signs up on OrngBot: an OrngBot account, its own cookie, and an OrngBot email linking back', async () => {
    const signup = await signUp(botOrigin, 'bot-owner@example.com', PASSWORD, '/plans');
    expect(cookie(signup, 'orngbot_signup')).not.toBeNull();
    expect(cookie(signup, 'orngpages_signup')).toBeNull();

    const [account] = await accounts('bot-owner@example.com');
    expect(account).toMatchObject({
      product: 'bot',
      pendingPrompt: null,
      signupReturnTo: '/plans',
    });

    const { mail, link, token } = mailTo('bot-owner@example.com', 'Verify your email');
    expect(link.origin).toBe(botOrigin);
    expect(link.pathname).toBe('/verify-email');
    expect(mail.fromName).toBe('OrngBot');
    expect(mail.html).toContain('OrngBot');

    // The link doesn't work from OrngPages' app, and stays usable.
    await verify(pagesOrigin, token!).then((res) => expect(res.status).toBe(401));
    const verified = await verify(botOrigin, token!);
    expect(verified.status).toBe(200);
    expect(verified.body.next).toBe('/plans');
    const session = cookie(verified, 'orngbot_rt');
    expect(session).not.toBeNull();
    expect(cookie(verified, 'orngpages_rt')).toBeNull();

    // Its session refreshes on OrngBot, and reaches the account's own routes.
    const refreshed = await request(server())
      .post('/api/v1/auth/refresh')
      .set('Origin', botOrigin)
      .set('Cookie', `orngbot_rt=${session}`)
      .expect(201);
    await request(server())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.email).toBe('bot-owner@example.com'));
    // Not OrngPages' routes (BS1.5).
    await request(server())
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('WRONG_PRODUCT'));
  });

  it('keeps the same email on both products as two accounts with two passwords', async () => {
    const email = 'both@example.com';
    await signUp(pagesOrigin, email, 'pages-password-1');
    await verify(pagesOrigin, mailTo(email, 'Verify your email').token!).then((res) =>
      expect(res.status).toBe(200),
    );
    testApp.mail.clear();
    await signUp(botOrigin, email, 'orngbot-password-2');
    const botVerify = mailTo(email, 'Verify your email');
    expect(botVerify.link.origin).toBe(botOrigin);
    await verify(botOrigin, botVerify.token!).then((res) => expect(res.status).toBe(200));

    const rows = await accounts(email);
    expect(rows.map((row) => row.product).toSorted()).toEqual(['bot', 'pages']);

    const login = (origin: string, password: string) =>
      request(server()).post('/api/v1/auth/login').set('Origin', origin).send({ email, password });
    expect((await login(botOrigin, 'pages-password-1')).status).toBe(401);
    expect((await login(pagesOrigin, 'orngbot-password-2')).status).toBe(401);
    const bot = await login(botOrigin, 'orngbot-password-2');
    expect(bot.status).toBe(201);
    expect(cookie(bot, 'orngbot_rt')).not.toBeNull();
    const pages = await login(pagesOrigin, 'pages-password-1');
    expect(pages.status).toBe(201);
    expect(cookie(pages, 'orngpages_rt')).not.toBeNull();
  });

  it('refuses an OrngBot session presented by OrngPages, and ends it', async () => {
    await signUp(botOrigin, 'cross@example.com');
    const verified = await verify(
      botOrigin,
      mailTo('cross@example.com', 'Verify your email').token!,
    );
    const session = cookie(verified, 'orngbot_rt')!;
    expect(session).toBeTruthy();

    await request(server())
      .post('/api/v1/auth/refresh')
      .set('Origin', pagesOrigin)
      .set('Cookie', `orngpages_rt=${session}`)
      .expect(401);
    // The whole family is revoked: it no longer works on OrngBot either.
    await request(server())
      .post('/api/v1/auth/refresh')
      .set('Origin', botOrigin)
      .set('Cookie', `orngbot_rt=${session}`)
      .expect(401);
  });

  it('answers a second OrngBot sign-up for the same inbox with OrngBot’s "existing account" email', async () => {
    await signUp(botOrigin, 'again@example.com');
    await verify(botOrigin, mailTo('again@example.com', 'Verify your email').token!);
    testApp.mail.clear();

    await signUp(botOrigin, 'again@example.com', 'another-password-3');
    const { mail } = mailTo('again@example.com', 'You already have an account');
    expect(mail.html).toContain(`href="${botOrigin}/login"`);
    expect(mail.html).toContain(`${botOrigin}/reset-password?token=`);
    expect(mail.fromName).toBe('OrngBot');
    expect(await accounts('again@example.com')).toHaveLength(1);
  });

  it('resets an OrngBot password from OrngBot only, with an OrngBot link', async () => {
    await signUp(botOrigin, 'reset@example.com');
    await verify(botOrigin, mailTo('reset@example.com', 'Verify your email').token!);

    // Asked from OrngPages: no OrngPages account has this email, so nothing is sent.
    await request(server())
      .post('/api/v1/auth/forgot-password')
      .set('Origin', pagesOrigin)
      .send({ email: 'reset@example.com' })
      .expect(204);
    expect(testApp.mail.sent.some((m) => m.subject === 'Reset your password')).toBe(false);

    await request(server())
      .post('/api/v1/auth/forgot-password')
      .set('Origin', botOrigin)
      .send({ email: 'reset@example.com' })
      .expect(204);
    const { link, token } = mailTo('reset@example.com', 'Reset your password');
    expect(link.origin).toBe(botOrigin);

    await request(server())
      .post('/api/v1/auth/reset-password')
      .set('Origin', pagesOrigin)
      .send({ token, password: 'brand-new-password-4' })
      .expect(401);
    await request(server())
      .post('/api/v1/auth/reset-password')
      .set('Origin', botOrigin)
      .send({ token, password: 'brand-new-password-4' })
      .expect(204);
    expect(mailTo('reset@example.com', 'Your password was changed').mail.fromName).toBe('OrngBot');
    await request(server())
      .post('/api/v1/auth/login')
      .set('Origin', botOrigin)
      .send({ email: 'reset@example.com', password: 'brand-new-password-4' })
      .expect(201);
  });

  it("keeps only a product's own return paths", async () => {
    // OrngBot's `/plans` means nothing on OrngPages: kept for OrngBot, dropped for OrngPages.
    await signUp(pagesOrigin, 'pages-next@example.com', PASSWORD, '/plans');
    const [pages] = await accounts('pages-next@example.com');
    expect(pages!.signupReturnTo).toBeNull();
    // Not a path either product knows.
    await request(server())
      .post('/api/v1/auth/signup')
      .set('Origin', botOrigin)
      .send({ email: 'evil-next@example.com', password: PASSWORD, next: '//evil.example.com' })
      .expect(422);
  });

  it('signs in with Google per product: one account and one identity on each', async () => {
    async function viaGoogle(origin: string, host: string | null = null) {
      const agent = request.agent(server());
      const started = await agent
        .get('/api/v1/auth/google/start?intent=signup&next=/plans')
        .set('Referer', `${origin}/signup`)
        .expect(302);
      const location = new URL(started.headers.location!);
      expect(location.origin).toBe('https://accounts.google.com');
      expect(location.searchParams.get('redirect_uri')).toBe(
        `${origin}/api/v1/auth/google/callback`,
      );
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
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });
      const callback = agent.get(
        `/api/v1/auth/google/callback?code=c-1&state=${location.searchParams.get('state')}`,
      );
      if (host) callback.set('X-Forwarded-Host', host);
      const response = await callback.expect(302);
      vi.restoreAllMocks();
      return response;
    }

    google = { sub: 'g-both', email: 'ana@gmail.com' };
    const bot = await viaGoogle(botOrigin);
    expect(bot.headers.location).toBe(`${botOrigin}/auth/google/done?new=1&next=%2Fplans`);
    expect(cookie(bot, 'orngbot_rt')).not.toBeNull();
    expect(cookie(bot, 'orngpages_rt')).toBeNull();

    const pages = await viaGoogle(pagesOrigin);
    expect(pages.headers.location).toMatch(new RegExp(`^${pagesOrigin}/auth/google/done`));
    expect(cookie(pages, 'orngpages_rt')).not.toBeNull();

    const rows = await accounts('ana@gmail.com');
    expect(rows.map((row) => row.product).toSorted()).toEqual(['bot', 'pages']);
    const identities = await dataSource
      .getRepository(UserIdentityEntity)
      .find({ where: { subject: 'g-both' } });
    expect(identities.map((row) => row.product).toSorted()).toEqual(['bot', 'pages']);

    // A callback for OrngBot that reaches OrngPages' host is refused: its cookie would land on the wrong host.
    const wrongHost = await viaGoogle(botOrigin, new URL(pagesOrigin).host);
    expect(wrongHost.headers.location).toBe(`${botOrigin}/signup?google=failed`);
    expect(cookie(wrongHost, 'orngbot_rt')).toBeNull();
  });

  it('signs out of OrngBot only', async () => {
    await signUp(botOrigin, 'out@example.com');
    const verified = await verify(botOrigin, mailTo('out@example.com', 'Verify your email').token!);
    const session = cookie(verified, 'orngbot_rt')!;
    const out = await request(server())
      .post('/api/v1/auth/logout')
      .set('Origin', botOrigin)
      .set('Cookie', `orngbot_rt=${session}`)
      .expect(204);
    expect(
      ((out.headers['set-cookie'] ?? []) as unknown as string[]).some((line) =>
        line.startsWith('orngbot_rt=;'),
      ),
    ).toBe(true);
    await request(server())
      .post('/api/v1/auth/refresh')
      .set('Origin', botOrigin)
      .set('Cookie', `orngbot_rt=${session}`)
      .expect(401);
  });
});
