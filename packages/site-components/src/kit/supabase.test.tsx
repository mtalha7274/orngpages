import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { supabaseStandIn } from './supabase-stand-in';

/** EXTERNAL-BACKEND-PLAN EB3.2, EB3.3: the client as the browser has it, and while a page renders on the server. */
describe('the Supabase client on a site', () => {
  it('is one per project and page, however often the code runs', async () => {
    const modules: Record<string, unknown> = {};
    Object.assign(globalThis, { __ORNGPAGES_VENDOR__: { modules } });
    await import('./supabase-browser');
    const { createClient } = modules['@supabase/supabase-js'] as {
      createClient: (url: string, key: string) => { auth: { stopAutoRefresh: () => unknown } };
    };
    const url = 'https://abcdefghijklmnopqrst.supabase.co';
    const client = createClient(url, 'sb_publishable_1');
    expect(createClient(url, 'sb_publishable_1')).toBe(client);
    expect(createClient(url, 'sb_publishable_2')).not.toBe(client);
    await client.auth.stopAutoRefresh();
  });

  it('answers nothing on the server, whatever the code does with it', async () => {
    const { createClient } = supabaseStandIn as { createClient: () => any };
    const supabase = createClient();
    const { data } = supabase.auth.onAuthStateChange(() => undefined);
    data.subscription.unsubscribe();
    let answered = false;
    void (async () => {
      const { data: rows, error } = await supabase.from('bookings').select('*').eq('id', 1);
      answered = Boolean(rows ?? error ?? true);
    })();
    const [first] = supabase.from('x');
    expect(first).toBeUndefined();
    expect(`${supabase.storage.from('a').getPublicUrl('b').data.publicUrl}`).toBe('');
    expect(new supabase.Thing()).toBe(supabase);
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    expect(answered).toBe(false);
    expect(renderToStaticMarkup(<img src={String(supabase.url)} alt="" />)).toContain('<img');
  });
});
