import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectBackendEntity, ProjectEntity, UserEntity } from '../../src/database/entities';
import { SupabaseSignInService } from '../../src/integrations/supabase/supabase-sign-in.service';
import { ProjectLifecycleService } from '../../src/publishing/project-lifecycle.service';
import { SupabaseWorld } from './supabase-world';

const API = 'https://api.example.test';
const HOOK = `${API}/api/v1/integrations/supabase/emails/`;

/** EXTERNAL-BACKEND-PLAN EB6.3: Supabase asks us to send an app's sign-in emails. */
describe('sign-in emails of owners’ Supabase projects (EB6.3)', () => {
  let world: SupabaseWorld;

  beforeAll(async () => {
    world = await SupabaseWorld.start({
      API_URL: API,
      RESEND_API_KEY: 'test',
      EMAIL_FROM: 'Test <hello@example.test>',
      APP_EMAIL_FROM: 'apps@example.test',
      SITE_SECRETS_KEYS: `v1:${randomBytes(32).toString('base64')}`,
      SITE_SECRETS_CURRENT: 'v1',
    });
  });
  beforeEach(async () => {
    await world.connected();
    world.testApp.mail.clear();
  });
  afterEach(() => world.clear());
  afterAll(() => world.stop());

  const setUp = (methods: ('email-link' | 'email-code' | 'google')[] = ['email-link']) =>
    world.get(SupabaseSignInService).setUp(world.project, { methods, newAccounts: 'open' }, {
      author: 'AI',
      ...world.writer,
      userId: world.project.userId,
    } as never);
  const backend = (project = world.project) =>
    world.db.getRepository(ProjectBackendEntity).findOneByOrFail({ projectId: project.id });

  /** As Supabase calls it, with the secret it was given. */
  const ask = (
    data: Record<string, string> = {},
    { id = randomUUID(), at = Date.now(), email = 'visitor@example.com', key = '' } = {},
  ) => {
    const body = JSON.stringify({
      user: { id: randomUUID(), email },
      email_data: {
        token: '123456',
        token_hash: 'hash_of_token',
        redirect_to: '',
        email_action_type: 'magiclink',
        site_url: 'https://notes.example.test',
        token_new: '',
        token_hash_new: '',
        ...data,
      },
    });
    const timestamp = String(Math.floor(at / 1000));
    const secret =
      key || String(world.remote.auth.hook_send_email_secrets).replace(/^v1,whsec_/, '');
    const signature = createHmac('sha256', Buffer.from(secret, 'base64'))
      .update(`${id}.${timestamp}.${body}`)
      .digest('base64');
    const url = new URL(String(world.remote.auth.hook_send_email_uri));
    return request(world.testApp.app.getHttpServer())
      .post(url.pathname + url.search)
      .set({
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': timestamp,
        'webhook-signature': `v1,${signature}`,
      })
      .send(body);
  };

  it('has Supabase ask us once sign-in by email is set up, and sends in the app’s name', async () => {
    await setUp();
    expect(world.remote.auth).toMatchObject({
      hook_send_email_enabled: true,
      hook_send_email_uri: `${HOOK}${(await backend()).id}?v=v1`,
      rate_limit_email_sent: 100,
    });
    const { body } = await world.api().get(`${world.base()}/overview`).expect(200);
    expect(body.now.signIn.emails).toBe('us');

    const { body: answer } = await ask().expect(200);
    expect(answer).toEqual({});
    const [mail] = world.testApp.mail.sent;
    expect(mail).toMatchObject({
      to: 'visitor@example.com',
      fromName: 'Notes',
      from: 'apps@example.test',
      subject: 'Sign in to Notes',
    });
    // EB6.13: nobody answers a sign-in link.
    expect(mail!.replyTo).toBeUndefined();
    expect(mail!.text).toContain(`https://${world.remote.ref}.supabase.co/auth/v1/verify?token=`);
    // A notice says "answer this email": to the owner.
    await ask({ email_action_type: 'password_changed_notification' }).expect(200);
    expect(world.testApp.mail.sent[1]).toMatchObject({
      subject: 'Your password for Notes was changed',
      replyTo: 'owner@example.com',
    });
    // Counted like every email an app sends.
    const [{ count }] = await world.db.query(
      `SELECT count(*)::int AS count FROM app_email_log WHERE "projectId" = $1 AND kind = 'sign_in'`,
      [world.project.id],
    );
    expect(count).toBe(2);
  });

  it('sends nothing for a caller who isn’t Supabase, an old call, or one it already sent', async () => {
    await setUp();
    await ask({}, { key: randomBytes(32).toString('base64') }).expect(401);
    await ask({}, { at: Date.now() - 10 * 60_000 }).expect(401);
    expect(world.testApp.mail.sent).toHaveLength(0);

    const id = randomUUID();
    await ask({}, { id }).expect(200);
    await ask({}, { id }).expect(200);
    expect(world.testApp.mail.sent).toHaveLength(1);
  });

  it('stops at a few emails per address, and tries again after the mail service failed', async () => {
    await setUp();
    const send = vi
      .spyOn(world.testApp.mail, 'send')
      .mockRejectedValueOnce(new Error('The mail service is down'));
    const id = randomUUID();
    const failed = await ask({}, { id, email: 'other@example.com' }).expect(200);
    expect(failed.body.error.http_code).toBe(503);
    expect((await ask({}, { id, email: 'other@example.com' })).body).toEqual({});
    send.mockRestore();

    for (let count = 0; count < 6; count += 1) {
      // eslint-disable-next-line no-await-in-loop -- one after the other, as a visitor would
      expect((await ask()).body).toEqual({});
    }
    expect((await ask()).body.error.http_code).toBe(429);
    expect((await ask({}, { email: 'someone@example.com' })).body).toEqual({});
  });

  it('sends only a few an hour for an app that isn’t published', async () => {
    await setUp();
    const send = async (count: number) => {
      const codes: (number | undefined)[] = [];
      for (let at = 0; at < count; at += 1) {
        // eslint-disable-next-line no-await-in-loop -- one after the other, to someone else each time
        const { body } = await ask({}, { email: `${randomUUID()}@example.com` });
        codes.push(body.error?.http_code);
      }
      return codes;
    };
    expect(await send(21)).toEqual([...Array.from({ length: 20 }, () => undefined), 429]);
    await world.db.getRepository(ProjectEntity).update(world.project.id, { status: 'PUBLISHED' });
    expect(await send(1)).toEqual([undefined]);
  });

  it('sends as the app the visitor is on, and not at all for one that was taken down', async () => {
    await setUp();
    const other = await world.addProject('Bookings');
    await world.connect(other);
    await world.db
      .getRepository(ProjectEntity)
      .update(other.id, { status: 'PUBLISHED', customDomain: 'bookings.example.com' });
    await ask({ redirect_to: 'https://bookings.example.com/account' }).expect(200);
    await ask({ redirect_to: 'https://elsewhere.example.com/' }).expect(200);
    expect(world.testApp.mail.sent.map((mail) => mail.fromName)).toEqual(['Bookings', 'Notes']);
    // EB6.6: the link opens the visitor's own site; one we don't serve gets Supabase's.
    const [ours, elsewhere] = world.testApp.mail.sent.map((mail) => mail.text);
    expect(ours).toContain('https://bookings.example.com/_auth/open?token=');
    expect(ours).not.toContain('supabase.co');
    expect(elsewhere).toContain(`https://${world.remote.ref}.supabase.co/auth/v1/verify?token=`);

    await world.db
      .getRepository(ProjectEntity)
      .update(world.project.id, { unpublishReason: 'TAKEDOWN' });
    expect((await ask()).body.error.http_code).toBe(403);
    await world.db.getRepository(ProjectEntity).update(world.project.id, { unpublishReason: null });
    await world.db
      .getRepository(UserEntity)
      .update({ id: world.project.userId }, { suspendedAt: new Date() });
    expect((await ask()).body.error.http_code).toBe(403);
    expect(world.testApp.mail.sent).toHaveLength(2);
  });

  it('leaves an owner’s own emails alone, and one they switched off stays off', async () => {
    world.remote.auth.smtp_host = 'smtp.example.com';
    await setUp();
    expect(world.remote.auth.hook_send_email_enabled).toBeUndefined();
    const { body } = await world.api().get(`${world.base()}/overview`).expect(200);
    expect(body.now.signIn.emails).toBe('own');

    world.remote.auth.smtp_host = null;
    await setUp();
    expect(world.remote.auth.hook_send_email_enabled).toBe(true);
    const check = () =>
      world.get(SupabaseSignInService).followAddresses(world.project.id, { always: true });
    // An address of before (another master key): set again.
    const uri = world.remote.auth.hook_send_email_uri;
    world.remote.auth.hook_send_email_uri = String(uri).replace('v=v1', 'v=v0');
    await check();
    expect(world.remote.auth.hook_send_email_uri).toBe(uri);
    world.remote.auth.hook_send_email_enabled = false;
    await check();
    expect(world.remote.auth.hook_send_email_enabled).toBe(false);
    // Supabase's own reach almost nobody: the owner hears it before publishing.
    const ready = await world.api().get(`/projects/${world.project.id}/publish-readiness`);
    expect(ready.body.warnings.map((row: { code: string }) => row.code)).toContain(
      'SUPABASE_EMAILS',
    );
  });

  it('doesn’t touch emails for Google alone', async () => {
    await setUp(['google']);
    expect(world.remote.auth.hook_send_email_enabled).toBeUndefined();
  });

  it('hands the emails to the other app on disconnect, and stops with the last one', async () => {
    await setUp();
    const other = await world.addProject('Bookings');
    await world.connect(other);
    await world.api().delete(world.base()).expect(204);
    expect(world.remote.auth.hook_send_email_uri).toContain((await backend(other)).id);
    await ask().expect(200);
    expect(world.testApp.mail.sent.at(-1)!.fromName).toBe('Bookings');

    // Deleted for good.
    await world.get(ProjectLifecycleService).softDelete(other);
    await world.get(ProjectLifecycleService).purge(other.id);
    expect(world.remote.auth.hook_send_email_enabled).toBe(false);
    await ask().expect(401);
  });
});
