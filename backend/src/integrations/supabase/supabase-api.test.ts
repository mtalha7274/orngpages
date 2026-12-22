import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSupabase } from './fake-supabase.test-helper';
import {
  authorizeUrl,
  describeSupabaseError,
  SupabaseApi,
  SupabaseApiError,
  supabaseErrorKind,
} from './supabase-api';
import { backendStatusOf } from './supabase-backend.service';

const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const kindOf = async (work: Promise<unknown>) =>
  supabaseErrorKind(await work.then(() => null).catch((error: unknown) => error));

describe('SupabaseApi (EB2.2)', () => {
  let fake: FakeSupabase;
  let waits: number[];
  let api: SupabaseApi;
  const ref = 'abcdefghijklmnopqrst';

  beforeEach(() => {
    fake = new FakeSupabase();
    waits = [];
    vi.stubGlobal('fetch', fake.fetch);
    let token = 0;
    api = new SupabaseApi(
      async (refresh) => {
        if (refresh) token += 1;
        return `token-${token}`;
      },
      async (ms) => {
        waits.push(ms);
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('waits as long as Supabase asks when it says slow down, then carries on', async () => {
    fake.next = [answer(429, {}, { 'retry-after': '2' }), answer(200, [])];
    await expect(api.projects()).resolves.toEqual([]);
    expect(waits).toEqual([2_000]);
  });

  it('gives up on a wait longer than a page can hold', async () => {
    fake.next = [answer(429, {}, { 'retry-after': '55' })];
    expect(await kindOf(api.projects())).toBe('limit');
    expect(waits).toEqual([]);
  });

  it('tries a refused token once with a fresh one, then says the approval ended', async () => {
    fake.next = [answer(401), answer(200, [])];
    await api.projects();
    expect(fake.calls.map((call) => call.headers.get('authorization'))).toEqual([
      'Bearer token-0',
      'Bearer token-1',
    ]);
    // Refused again, and a plain read is refused too.
    fake.next = [answer(401), answer(401), answer(401)];
    expect(await kindOf(api.projects())).toBe('revoked');
  });

  it('tells a 401 about the request from an approval that ended (EB1.4)', async () => {
    const smtp = {
      message: 'Custom SMTP required to configure SMTP_SENDER_NAME or RATE_LIMIT_EMAIL_SENT.',
    };
    fake.next = [answer(401, smtp), answer(401, smtp), answer(200, [])];
    const error = await api
      .updateAuthConfig(ref, { rate_limit_email_sent: 2 })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: 'refused', message: smtp.message });
    expect(fake.calls.at(-1)).toMatchObject({ method: 'GET', path: '/v1/organizations' });
  });

  it('tells a write that may have happened from one that did not', async () => {
    fake.down = true;
    expect(await kindOf(api.restore(ref))).toBe('uncertain');
    expect(await kindOf(api.projects())).toBe('busy');
    fake.down = false;
    fake.next = [answer(502)];
    expect(await kindOf(api.restore(ref))).toBe('uncertain');
    fake.next = [answer(503)];
    expect(await kindOf(api.restore(ref))).toBe('busy');
  });

  it('never sends a write twice on its own', async () => {
    fake.down = true;
    await kindOf(api.migrate(ref, { query: 'select 1', name: 'x', idempotencyKey: 'k' }));
    expect(fake.calls).toHaveLength(1);
  });

  it('keeps Supabase’s words for a refusal, and out of the log line', async () => {
    fake.next = [answer(400, { message: 'relation "orders" does not exist' })];
    const error = await api
      .migrate(ref, { query: 'x', name: 'x', idempotencyKey: 'k' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SupabaseApiError);
    expect((error as Error).message).toContain('orders');
    expect(describeSupabaseError(error)).toBe('kind=refused status=400');
  });

  it('refuses an answer that is not what Supabase documents', async () => {
    fake.next = [
      answer(200, [{ ref: 'https://evil.example', name: 'x', region: 'x', status: 'x' }]),
    ];
    expect(await kindOf(api.projects())).toBe('refused');
    fake.next = [new Response('<html>', { status: 200 })];
    expect(await kindOf(api.projects())).toBe('refused');
  });

  it('builds paths only from a real project id', async () => {
    expect(() => api.project('../organizations')).toThrow(SupabaseApiError);
    expect(fake.calls).toHaveLength(0);
  });

  it('asks for the approval with PKCE, and our own address to come back to', () => {
    const url = new URL(
      authorizeUrl({
        clientId: 'client',
        redirectUri: 'https://app.example/connect/supabase/callback',
        state: 'state',
        challenge: 'challenge',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://api.supabase.com/v1/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client',
      redirect_uri: 'https://app.example/connect/supabase/callback',
      response_type: 'code',
      state: 'state',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
    });
  });

  it('reads Supabase’s status words, and takes one it doesn’t know as on its way', () => {
    expect(
      ['ACTIVE_HEALTHY', 'COMING_UP', 'INACTIVE', 'REMOVED', 'INIT_FAILED', 'SOMETHING_NEW'].map(
        backendStatusOf,
      ),
    ).toEqual(['ready', 'starting', 'paused', 'gone', 'failed', 'starting']);
  });
});
