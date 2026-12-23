import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SiteSecretEventEntity } from '../../src/database/entities';
import { ChangeRefused } from '../../src/integrations/supabase/supabase-changes.service';
import {
  type NewDeploy,
  SupabaseFunctionsService,
} from '../../src/integrations/supabase/supabase-functions.service';
import { SupabaseConnectionsService } from '../../src/integrations/supabase/supabase-connections.service';
import { SupabaseChangesService } from '../../src/integrations/supabase/supabase-changes.service';
import { SupabaseWorld } from './supabase-world';

const HELLO = `import { withSupabase } from 'npm:@supabase/server@1';
export default {
  fetch: withSupabase({ auth: 'user' }, async () => new Response('hello')),
};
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

/** EXTERNAL-BACKEND-PLAN EB4.4, EB4.5: server functions and the keys they read. */
describe('Supabase: functions and keys (EB4.4, EB4.5)', () => {
  let world: SupabaseWorld;

  beforeAll(async () => {
    world = await SupabaseWorld.start();
  });
  beforeEach(() => world.connected());
  afterEach(() => world.clear());
  afterAll(() => world.stop());

  const deploy = (input: Partial<NewDeploy> & { name: string }) =>
    world
      .get(SupabaseFunctionsService)
      .deploy(
        world.project,
        { summary: 'A function', access: 'signed-in', schedule: null, ...input },
        world.writer,
      );

  async function states() {
    const { connectionId, ref } = await world.get(SupabaseChangesService).ready(world.project.id);
    const files = await world.files();
    return world
      .get(SupabaseConnectionsService)
      .use(connectionId, (api) =>
        world.get(SupabaseFunctionsService).states(world.project.id, ref, files, api),
      );
  }

  const save = (name: string, value: string, more: object = {}, project = world.project) =>
    world
      .api()
      .put(`/projects/${project.id}/app/secrets/${name}`)
      .send({ value, ...more });

  it('deploys a signed-in function at once, and knows when its file changed since', async () => {
    await world.write({ 'supabase/functions/hello/index.ts': HELLO });
    expect(await states()).toMatchObject([{ name: 'hello', state: 'not-deployed' }]);
    const change = await deploy({ name: 'hello' });
    expect(change).toMatchObject({ status: 'applied', saved: true, risks: [] });
    expect(world.remote.functions).toMatchObject([
      {
        slug: 'hello',
        verify_jwt: true,
        files: { 'supabase/functions/hello/index.ts': HELLO },
      },
    ]);
    expect((await world.files()).get('supabase/config.toml')).toContain(
      '[functions.hello]\nverify_jwt = true',
    );
    expect(await states()).toMatchObject([{ name: 'hello', state: 'live', access: 'signed-in' }]);

    await world.write({ 'supabase/functions/hello/index.ts': HELLO.replace('hello', 'hi') });
    expect(await states()).toMatchObject([{ name: 'hello', state: 'changed' }]);
    // The same access again: no question, a new version.
    expect((await deploy({ name: 'hello' })).status).toBe('applied');
    expect(world.remote.functions[0]!.version).toBe(2);
  });

  it('puts a webhook live once its keys are saved, and notes what it can do', async () => {
    await world.write({ 'supabase/functions/stripe-webhook/index.ts': WEBHOOK });
    const webhook = { name: 'stripe-webhook', access: 'webhook' as const };
    await expect(deploy(webhook)).rejects.toThrow(
      /STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, which aren’t set/,
    );
    await save('STRIPE_SECRET_KEY', 'value-one').expect(200);
    const { body } = await save('STRIPE_WEBHOOK_SECRET', 'value-two').expect(200);
    expect(body.backend).toBe('sent');
    expect(world.remote.secrets).toEqual({
      STRIPE_SECRET_KEY: 'value-one',
      STRIPE_WEBHOOK_SECRET: 'value-two',
    });
    expect(await world.db.getRepository(SiteSecretEventEntity).countBy({ action: 'SEND' })).toBe(2);

    const change = await deploy(webhook);
    expect(change.status).toBe('applied');
    expect(change.risks).toEqual([
      expect.stringMatching(/takes calls from another service/),
      'The function stripe-webhook can use your keys STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET.',
    ]);
    expect(world.remote.functions[0]).toMatchObject({
      verify_jwt: false,
      files: { 'supabase/functions/stripe-webhook/index.ts': WEBHOOK },
    });
    // Nothing new to say about it the next time.
    expect(await deploy(webhook)).toMatchObject({ status: 'applied', risks: [] });
  });

  it('asks the owner when someone else’s AI deploys with their keys, and runs the code that was shown', async () => {
    await world.write({ 'supabase/functions/stripe-webhook/index.ts': WEBHOOK });
    await save('STRIPE_SECRET_KEY', 'value-one').expect(200);
    await save('STRIPE_WEBHOOK_SECRET', 'value-two').expect(200);
    const change = await world
      .get(SupabaseFunctionsService)
      .deploy(
        world.project,
        { name: 'stripe-webhook', summary: 'Payments', access: 'webhook', schedule: null },
        { ...world.writer, actorUserId: world.project.userId },
      );
    expect(change.status).toBe('waiting');
    expect(world.remote.functions).toEqual([]);
    const shown = await world.waiting();
    expect(shown.code).toEqual([
      { path: 'supabase/functions/stripe-webhook/index.ts', content: WEBHOOK },
    ]);
    // Changed while it waits: the yes is still for what was shown.
    await world.write({
      'supabase/functions/stripe-webhook/index.ts': WEBHOOK.replace("'ok'", "'other'"),
    });
    await world.answer(shown, true).expect(200);
    expect(world.remote.functions[0]).toMatchObject({
      files: { 'supabase/functions/stripe-webhook/index.ts': WEBHOOK },
    });
  });

  it('runs a function on a timer, with a key only the timer and the function know', async () => {
    await world.write({ 'supabase/functions/send-reminder/index.ts': REMINDER });
    const daily = { name: 'send-reminder', access: 'schedule' as const, schedule: '0 18 * * *' };
    await expect(deploy({ ...daily, schedule: null })).rejects.toThrow(ChangeRefused);
    expect((await deploy(daily)).status).toBe('applied');
    const jobs = await world.database.client.query('select * from cron.job');
    expect(jobs.rows).toMatchObject([
      { jobname: 'function-send-reminder', schedule: '0 18 * * *' },
    ]);
    expect(jobs.rows[0].command).toContain(
      `${world.remote.ref}.supabase.co/functions/v1/send-reminder`,
    );
    const key = world.remote.secrets.SCHEDULE_KEY!;
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const kept = await world.database.client.query('select * from vault.secrets');
    expect(kept.rows).toMatchObject([{ name: 'schedule_key', secret: key }]);
    // The value is in neither the timer nor any SQL we sent.
    expect(jobs.rows[0].command).not.toContain(key);
    expect(
      world.fake.calls.some((call) =>
        JSON.stringify((call.body as { query?: string })?.query ?? '').includes(key),
      ),
    ).toBe(false);
    expect((await world.files()).get('supabase/config.toml')).toContain('0 18 * * *');

    // Another time, the same key; then no timer any more.
    await deploy({ ...daily, schedule: '0 9 * * *' });
    expect(world.remote.secrets.SCHEDULE_KEY).toBe(key);
    await deploy({ name: 'send-reminder', access: 'signed-in' });
    expect((await world.database.client.query('select * from cron.job')).rows).toEqual([]);
  });

  it('takes a function and its timer off Supabase, and can put it back', async () => {
    await world.write({ 'supabase/functions/send-reminder/index.ts': REMINDER });
    const daily = { name: 'send-reminder', access: 'schedule' as const, schedule: '0 18 * * *' };
    expect((await deploy(daily)).status).toBe('applied');
    const remove = (name: string) =>
      world
        .get(SupabaseFunctionsService)
        .remove(world.project, { name, summary: 'No more reminders' }, world.writer);

    const change = await remove('send-reminder');
    expect(change).toMatchObject({ status: 'applied', saved: true, risks: [] });
    expect(world.remote.functions).toEqual([]);
    expect((await world.database.client.query('select * from cron.job')).rows).toEqual([]);
    expect((await world.files()).get('supabase/config.toml')).not.toContain('send-reminder');
    // Its files stay, so it can go back up.
    expect(await states()).toMatchObject([{ name: 'send-reminder', state: 'not-deployed' }]);
    await expect(remove('send-reminder')).rejects.toThrow(/No function called send-reminder/);
    expect((await deploy(daily)).status).toBe('applied');
    expect(await states()).toMatchObject([{ name: 'send-reminder', state: 'live' }]);
    expect((await world.database.client.query('select * from cron.job')).rows).toHaveLength(1);
  });

  it('notes only what is new', async () => {
    await world.write({ 'supabase/functions/hello/index.ts': HELLO });
    expect((await deploy({ name: 'hello', access: 'public' })).risks).toEqual([
      'Anyone on the internet can call the function hello, without signing in.',
    ]);
    await world.write({
      'supabase/functions/hello/index.ts': HELLO.replace(
        'async () => new',
        "async (_r: Request, ctx: any) => (await ctx.supabaseAdmin.from('a').select()) && new",
      ),
    });
    expect((await deploy({ name: 'hello', access: 'public' })).risks).toEqual([
      expect.stringMatching(/skips the access rules/),
    ]);
  });

  it('sends keys saved before Supabase was connected, and never replaces one that is there', async () => {
    world.remote.secrets.MAIL_KEY = 'theirs';
    const other = await world.addProject('Staff');
    await save('SMS_KEY', 'sms', {}, other).expect(200);
    await save('MAIL_KEY', 'ours', {}, other).expect(200);
    await world.connect(other);
    expect(world.remote.secrets).toMatchObject({ MAIL_KEY: 'theirs', SMS_KEY: 'sms' });
  });

  it('asks before one project’s key replaces another’s, and leaves it there on a delete', async () => {
    const other = await world.addProject('Staff');
    await world.connect(other);
    await save('SMS_KEY', 'one').expect(200);
    const { body } = await save('SMS_KEY', 'two', {}, other).expect(409);
    expect(body.error.code).toBe('SECRET_SHARED');
    expect(world.remote.secrets.SMS_KEY).toBe('one');
    await save('SMS_KEY', 'two', { replaceShared: true }, other).expect(200);
    expect(world.remote.secrets.SMS_KEY).toBe('two');
    await world.api().delete(`/projects/${other.id}/app/secrets/SMS_KEY`).expect(204);
    expect(world.remote.secrets.SMS_KEY).toBe('two');
    await world.api().delete(`/projects/${world.project.id}/app/secrets/SMS_KEY`).expect(204);
    expect(world.remote.secrets.SMS_KEY).toBeUndefined();
  });

  it('saves a key when Supabase is down, and sends it with the deploy that needs it', async () => {
    world.fake.down = true;
    expect((await save('SMS_KEY', 'sms').expect(200)).body).toMatchObject({ backend: 'later' });
    world.fake.down = false;
    await world.write({
      'supabase/functions/hello/index.ts': HELLO.replace("'hello'", "Deno.env.get('SMS_KEY')"),
    });
    await deploy({ name: 'hello' });
    expect(world.remote.secrets.SMS_KEY).toBe('sms');
  });
});
