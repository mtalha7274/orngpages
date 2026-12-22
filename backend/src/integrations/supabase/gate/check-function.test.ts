import type { FunctionAccess } from '@repo/shared/backend';
import { describe, expect, it } from 'vitest';
import { checkFunction, scheduleRefusal } from './check-function';

const HELLO = `import { withSupabase } from 'npm:@supabase/server@1';
export default { fetch: withSupabase({ auth: 'user' }, async (_req, ctx) => {
  const { data } = await ctx.supabase.from('bookings').select('*');
  return Response.json(data);
}) };`;

// Made up, and in pieces: a scanner would take them for real ones.
const STRIPE_LIKE = ['sk', 'live', 'a1B2'.repeat(6)].join('_');
const SUPABASE_LIKE = ['sb', 'secret', 'a1B2'.repeat(6)].join('_');

const check = (
  source: string,
  access: FunctionAccess = 'signed-in',
  more: Record<string, string> = {},
) =>
  checkFunction(
    'hello',
    access,
    new Map(Object.entries({ 'supabase/functions/hello/index.ts': source, ...more })),
  );

describe('what a function may be (EB4.4)', () => {
  it('takes a signed-in function, and sends only the files it reaches', async () => {
    const found = await check(
      `import { say } from '../_shared/say.ts';\n${HELLO}\nconsole.log(say());`,
      'signed-in',
      {
        'supabase/functions/_shared/say.ts': 'export const say = (): string => "hi";',
        'supabase/functions/_shared/unused.ts': 'export {};',
      },
    );
    expect(found).toMatchObject({ refusals: [], secrets: [], fullRights: false });
    expect(found.files.map((file) => file.path)).toEqual([
      'supabase/functions/hello/index.ts',
      'supabase/functions/_shared/say.ts',
    ]);
  });

  it('names the keys it reads and whether it skips the access rules', async () => {
    const found = await check(
      `import Stripe from 'npm:stripe@17';
       const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);
       const url = Deno.env.get("SUPABASE_URL");
       export default { fetch: async (_r: Request, ctx: any) => { await ctx.supabaseAdmin.from('orders').insert({ url, stripe }); return new Response('ok'); } };`,
      'public',
    );
    expect(found).toMatchObject({ refusals: [], secrets: ['STRIPE_SECRET_KEY'], fullRights: true });
  });

  it.each<[string, string, FunctionAccess, RegExp]>([
    ['code that does not parse', 'export default {', 'signed-in', /doesn't parse.*index\.ts:1/],
    ['a package without a version', `import 'npm:stripe'; ${HELLO}`, 'signed-in', /a version/],
    [
      'code from an address',
      `import 'https://a.test/x.ts'; ${HELLO}`,
      'signed-in',
      /can't be imported/,
    ],
    ['a bare package', `import 'stripe'; ${HELLO}`, 'signed-in', /can't be imported/],
    [
      'a site file',
      `import '../../../src/lib/x.ts'; ${HELLO}`,
      'signed-in',
      /isn't in this function's folder/,
    ],
    [
      'another function',
      `import '../other/index.ts'; ${HELLO}`,
      'signed-in',
      /isn't in this function's folder/,
    ],
    ['a missing file', `import './gone.ts'; ${HELLO}`, 'signed-in', /no such file/],
    [
      'a key written in',
      `const k = '${STRIPE_LIKE}'; ${HELLO} console.log(k)`,
      'signed-in',
      /a key written into it/,
    ],
    [
      'a Supabase key',
      `const k = '${SUPABASE_LIKE}'; ${HELLO} console.log(k)`,
      'signed-in',
      /a key written into it/,
    ],
    ['every key at once', `${HELLO} console.log(Deno.env.toObject())`, 'signed-in', /by its name/],
    [
      'a key by a worked-out name',
      `${HELLO} console.log(Deno.env.get('A' + Math.random()))`,
      'signed-in',
      /by its name/,
    ],
    [
      'the environment under another name',
      `const e = Deno.env; ${HELLO} console.log(e)`,
      'signed-in',
      /by its name/,
    ],
    [
      'Deno handed on',
      `const { env } = Deno; ${HELLO} console.log(env)`,
      'signed-in',
      /by its name/,
    ],
    ['process.env', `${HELLO} console.log(process.env.X)`, 'signed-in', /not process\.env/],
    ['a schedule anyone can call', HELLO, 'schedule', /checks who asks/],
    ['a webhook that trusts everyone', HELLO, 'webhook', /signature/],
  ])('refuses %s', async (_name, source, access, reason) => {
    expect((await check(source, access)).refusals.join('\n')).toMatch(reason);
  });

  it('says when there is no such function', async () => {
    expect((await checkFunction('nope', 'public', new Map())).refusals[0]).toMatch(
      /no supabase\/functions\/nope/,
    );
  });

  it('leaves comments and ordinary texts alone', async () => {
    const found = await check(
      `// ${STRIPE_LIKE} is what a key looks like\nconst t = 'Your booking is confirmed for Monday'; ${HELLO} console.log(t)`,
    );
    expect(found.refusals).toEqual([]);
  });
});

describe('schedules', () => {
  it.each(['0 18 * * *', '*/15 * * * *', '30 6 * * 1-5', '0 0 1,15 * *'])('takes %s', (cron) => {
    expect(scheduleRefusal(cron)).toBeNull();
  });
  it.each([
    '* * * * *',
    '*/2 * * * *',
    '10 seconds',
    '@daily',
    `0 0 * * *'); drop table a; --`,
    '0 18 * *',
  ])('refuses %s', (cron) => {
    expect(scheduleRefusal(cron)).not.toBeNull();
  });
});
