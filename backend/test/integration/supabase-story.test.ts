import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Client } from '@modelcontextprotocol/client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProjectEntity } from '../../src/database/entities';
import { PublishProcessingModule } from '../../src/publishing/publish-processing.module';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { createSitesTestApp } from '../sites-app';
import { SupabaseWorld } from './supabase-world';

const BOOKINGS_TABLE = `create table public.bookings (id bigint generated always as identity primary key, user_id uuid not null default auth.uid(), day date not null, seats int not null, paid boolean not null default false);
alter table public.bookings enable row level security;
grant select, insert on public.bookings to authenticated;
create policy "See your own" on public.bookings for select to authenticated using ((select auth.uid()) = user_id);
create policy "Book for yourself" on public.bookings for insert to authenticated with check ((select auth.uid()) = user_id);`;

const PAGE = `import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function Bookings() {
  const [days, setDays] = useState<string[] | null>(null);
  useEffect(() => {
    void supabase.from('bookings').select('day').then(({ data }) => setDays((data ?? []).map((row) => row.day)));
  }, []);
  const signIn = () => supabase.auth.signInWithOtp({ email: 'a@example.com', options: { emailRedirectTo: window.location.href } });
  return (
    <main>
      <h1>Your bookings</h1>
      {days === null ? <p>Loading</p> : days.map((day) => <p key={day}>{day}</p>)}
      <button onClick={() => void signIn()}>Sign in</button>
    </main>
  );
}
`;

const WEBHOOK = `import Stripe from 'npm:stripe@17';
export default {
  fetch: async (req: Request) => {
    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);
    await stripe.webhooks.constructEventAsync(await req.text(), req.headers.get('stripe-signature')!, Deno.env.get('STRIPE_WEBHOOK_SECRET')!);
    return new Response('ok');
  },
};
`;

const REMINDER = `export default {
  fetch: async (req: Request) => {
    if (req.headers.get('x-schedule-key') !== Deno.env.get('SCHEDULE_KEY')) return new Response(null, { status: 401 });
    return new Response('sent');
  },
};
`;

const ANN = '6f1d6d1e-6c0b-4d3a-9b0a-5f6f9f5b2a11';
const BEN = '6f1d6d1e-6c0b-4d3a-9b0a-5f6f9f5b2a12';

/**
 * EXTERNAL-BACKEND-PLAN EB7.1: a booking app from nothing to live, as an owner and their AI go through it: only the
 * tools, the owner's own pages and visitors. Then the ways it could go wrong (section 5).
 */
describe('an app on the owner’s Supabase, start to end (EB7.1)', () => {
  let world: SupabaseWorld;
  let sites: NestExpressApplication;
  let ai: Client;

  beforeAll(async () => {
    world = await SupabaseWorld.start(
      {
        API_URL: 'https://api.example.test',
        RESEND_API_KEY: 'test',
        EMAIL_FROM: 'Test <hello@example.test>',
        SITE_SECRETS_KEYS: `v1:${randomBytes(32).toString('base64')}`,
        SITE_SECRETS_CURRENT: 'v1',
      },
      [PublishProcessingModule],
    );
    sites = await createSitesTestApp(world.testApp.storage);
  });
  beforeEach(async () => {
    await world.connected();
    world.testApp.mail.clear();
    const { tokens } = await connect(
      world.testApp.app,
      { id: world.project.userId },
      {
        allProjects: true,
        scopes: ['projects:read', 'projects:write', 'projects:publish', 'contacts:read'],
      },
    );
    ai = await mcpClient(world.testApp.app, tokens.access_token);
  });
  afterEach(async () => {
    await ai.close();
    await world.clear();
  });
  afterAll(async () => {
    await sites.close();
    await world.stop();
  });

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    callTool(ai, name, { projectId: world.project.id, ...args });
  /** The same, where anything but a good answer is a failure. */
  const does = async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, body } = await call(name, args);
    if (isError) throw new Error(`${name}: ${JSON.stringify(body)}`);
    return body as Record<string, any>;
  };
  const addTable = () =>
    does('change_database', {
      name: 'add_bookings',
      summary: 'Bookings, each one seen by who made it',
      sql: BOOKINGS_TABLE,
      rollback: 'drop table public.bookings;',
    });
  const addPage = async () => {
    const { files } = await does('read_files', { paths: ['site.json'] });
    const config = JSON.parse(files[0].content);
    config.pages.push({
      path: '/bookings',
      file: 'src/pages/Bookings.tsx',
      title: 'Bookings',
      render: 'app',
    });
    return does('apply_changes', {
      summary: 'A page for bookings',
      changes: [
        { kind: 'write', path: 'src/pages/Bookings.tsx', content: PAGE, expectedSha: null },
        {
          kind: 'write',
          path: 'site.json',
          content: JSON.stringify(config, null, 2),
          expectedSha: files[0].sha,
        },
      ],
    });
  };
  const visit = async (path: string) => {
    const { slug } = await world.db.getRepository(ProjectEntity).findOneByOrFail({
      id: world.project.id,
    });
    return request(sites.getHttpServer())
      .get(path)
      .set('Host', `${slug}.${process.env.ROOT_DOMAIN}`);
  };

  it('goes from nothing to a live booking app, and lets go of it cleanly', async () => {
    // The data, with rules that hold for real visitors.
    expect(await addTable()).toMatchObject({
      status: 'applied',
      whoCanSeeWhat: [{ table: 'bookings', read: 'Only the person it belongs to' }],
    });
    const visitor = (who: string | null, sql: string) => world.database.as(who, sql);
    await visitor(ANN, `insert into public.bookings (day, seats) values ('2027-01-05', 2)`);
    expect(await visitor(ANN, 'select seats from public.bookings')).toEqual([{ seats: 2 }]);
    expect(await visitor(BEN, 'select seats from public.bookings')).toEqual([]);
    await expect(visitor(null, 'select seats from public.bookings')).rejects.toThrow(/permission/);

    // Its page, and people signing in.
    const page = await addPage();
    expect(await does('set_up_sign_in', { methods: ['email-link'] })).toMatchObject({
      status: 'applied',
    });
    const body = JSON.stringify({
      user: { email: 'ann@example.com' },
      email_data: {
        token: '123456',
        token_hash: 'hash_of_token',
        redirect_to: '',
        email_action_type: 'signup',
      },
    });
    const id = randomUUID();
    const at = String(Math.floor(Date.now() / 1000));
    const secret = String(world.remote.auth.hook_send_email_secrets).slice('v1,whsec_'.length);
    const signature = createHmac('sha256', Buffer.from(secret, 'base64'))
      .update(`${id}.${at}.${body}`)
      .digest('base64');
    await request(world.testApp.app.getHttpServer())
      .post(new URL(String(world.remote.auth.hook_send_email_uri)).pathname)
      .set({
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': at,
        'webhook-signature': `v1,${signature}`,
      })
      .send(body)
      .expect(200);
    expect(world.testApp.mail.sent.at(-1)).toMatchObject({
      to: 'ann@example.com',
      subject: 'Confirm your email for Notes',
    });

    // Payments: the owner's keys, then the webhook. And a reminder every evening.
    await does('add_owner_steps', {
      steps: [
        {
          key: 'stripe-key',
          title: 'Save your Stripe key',
          steps: ['Copy the secret key from Stripe'],
          secretName: 'STRIPE_SECRET_KEY',
        },
      ],
    });
    await does('apply_changes', {
      summary: 'Payments and reminders',
      changes: [
        {
          kind: 'write',
          path: 'supabase/functions/stripe-webhook/index.ts',
          content: WEBHOOK,
          expectedSha: null,
        },
        {
          kind: 'write',
          path: 'supabase/functions/send-reminder/index.ts',
          content: REMINDER,
          expectedSha: null,
        },
      ],
    });
    const webhook = {
      name: 'stripe-webhook',
      summary: 'Marks a booking as paid',
      access: 'webhook',
    };
    expect((await call('deploy_function', webhook)).isError).toBe(true);
    for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) {
      // eslint-disable-next-line no-await-in-loop -- as the owner does it
      await world
        .api()
        .put(`/projects/${world.project.id}/app/secrets/${name}`)
        .send({ value: `value-of-${name}` })
        .expect(200);
    }
    expect(await does('deploy_function', webhook)).toMatchObject({
      status: 'applied',
      goodToKnow: [expect.any(String), expect.stringContaining('STRIPE_SECRET_KEY')],
    });
    expect(
      await does('deploy_function', {
        name: 'send-reminder',
        summary: 'Reminds people the evening before',
        access: 'schedule',
        schedule: '0 18 * * *',
      }),
    ).toMatchObject({ status: 'applied' });

    // All of it, as the AI reads it back: never a key.
    const state = await does('get_backend');
    expect(state).toMatchObject({
      status: 'ready',
      problems: [],
      waiting: [],
      functions: [
        { name: 'send-reminder', state: 'live', schedule: '0 18 * * *' },
        { name: 'stripe-webhook', state: 'live', access: 'webhook' },
      ],
      signIn: { methods: ['email-link'], emails: 'Sent for you, in your app’s name' },
    });
    expect(JSON.stringify(state)).not.toMatch(/value-of-|sb_secret|whsec_|sbp_/);

    // Live, talking to this Supabase project and no other.
    expect(await does('run_check')).toMatchObject({ builds: true, backend: { problems: [] } });
    expect(await does('publish_project', { confirm: true })).toMatchObject({ status: 'LIVE' });
    const live = await visit('/bookings');
    expect(live.status).toBe(200);
    expect(live.text).toContain('Your bookings');
    expect(live.headers['content-security-policy']).toMatch(
      new RegExp(`connect-src[^;]*https://${world.remote.ref}\\.supabase\\.co`),
    );
    const home = await does('get_project');
    const liveUrl = new URL(home.publish.liveUrl ?? home.liveUrl).origin;
    expect(String(world.remote.auth.uri_allow_list).split(',')).toContain(liveUrl);

    // Undo takes the page back, never the data.
    await does('undo', { versionId: page.versionId });
    expect((await world.files()).has('src/pages/Bookings.tsx')).toBe(false);
    expect((await does('get_backend')).tables).toMatchObject([{ name: 'bookings' }]);

    // Let go: the data and the live site stay, our emails stop.
    await world.api().delete(world.base()).expect(204);
    expect(await visitor(ANN, 'select seats from public.bookings')).toEqual([{ seats: 2 }]);
    expect(world.remote.auth.hook_send_email_enabled).toBe(false);
    expect(world.remote.functions).toHaveLength(2);
    expect((await visit('/bookings')).status).toBe(200);
    expect(await does('get_backend')).toMatchObject({ status: 'not-connected' });
  }, 120_000);

  it('refuses what would open the data, whoever asks for it', async () => {
    await addTable();
    await world.database.as(
      ANN,
      `insert into public.bookings (day, seats) values ('2027-01-05', 2)`,
    );
    const attempts = {
      'a table without rules': 'create table public.staff (id int primary key, pay int);',
      'rules switched off': 'alter table public.bookings disable row level security;',
      'SQL we can’t read': `do $$ begin execute 'drop table public.bookings'; end $$;`,
      'Supabase’s own tables': 'grant select on auth.users to anon;',
      'a rule that lets in everyone': `create policy "All" on public.bookings for select to anon using (true); grant select on public.bookings to anon;`,
    };
    for (const [what, sql] of Object.entries(attempts)) {
      // eslint-disable-next-line no-await-in-loop -- one change at a time
      const { isError, body } = await call('change_database', {
        name: 'try_it',
        summary: what,
        sql,
      });
      // Refused, or waiting for the owner: never run.
      expect([what, isError || body.status === 'waiting']).toEqual([what, true]);
    }
    await expect(world.database.as(null, 'select * from public.bookings')).rejects.toThrow(
      /permission/,
    );
    // A key in a page never gets saved.
    const leaked = await call('write_file', {
      path: 'src/lib/admin.ts',
      content: `export const key = '${['sb', 'secret', 'a1'.repeat(12)].join('_')}';\n`,
      expectedSha: null,
      summary: 'A key',
    });
    expect(leaked.isError).toBe(true);
    // Reading can't write, and can't read who has an account.
    for (const sql of ['delete from public.bookings', 'select email from auth.users']) {
      // eslint-disable-next-line no-await-in-loop -- one after the other
      expect((await call('query_database', { sql })).isError).toBe(true);
    }
  });

  it('stops a first publish once someone opened the data on Supabase itself', async () => {
    await addTable();
    await addPage();
    await world.database.client.query(
      'alter table public.bookings disable row level security; grant select on public.bookings to anon',
    );
    const refused = await call('publish_project', { confirm: true });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.body)).toContain('bookings');
  });
});
