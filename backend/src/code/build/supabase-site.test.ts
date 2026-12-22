import { FIXTURE_ASSETS, FIXTURE_SETTINGS } from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { BACKEND_CONFIG_PATH, backendConfigFile } from '@repo/shared/backend';
import { describe, expect, it } from 'vitest';
import { buildCsp } from '../../site-host/csp';
import { renderCodeSite } from '../publish/render-code-site';
import { syncScaffold } from '../scaffold';
import { SiteBuildService } from './site-build.service';

const REF = 'abcdefghijklmnopqrst';
const KEY = `sb_publishable_${'0a'.repeat(8)}`;

const TYPES = `export type Database = {
  public: {
    Tables: {
      bookings: {
        Row: { id: string; name: string; seats: number };
        Insert: { id?: string; name: string; seats: number };
        Update: { id?: string; name?: string; seats?: number };
        Relationships: [];
      };
    };
    Views: { [name in never]: never };
    Functions: { [name in never]: never };
    Enums: { [name in never]: never };
    CompositeTypes: { [name in never]: never };
  };
};
`;

const BOOKINGS = `import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function Bookings() {
  const [names, setNames] = useState<string[] | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setEmail(session?.user.email ?? null));
    supabase.from('bookings').select('name, seats').then(({ data: rows }) => setNames((rows ?? []).map((row) => row.name)));
    return () => data.subscription.unsubscribe();
  }, []);
  async function add() {
    await supabase.from('bookings').insert({ name: 'Amal', seats: 2 });
    await supabase.functions.invoke('send-reminder', { body: { name: 'Amal' } });
  }
  return (
    <main>
      <h1>Bookings</h1>
      <p>{email ?? 'Signed out'}</p>
      {names === null ? <p>Loading</p> : names.map((name) => <p key={name}>{name}</p>)}
      <button onClick={add}>Add</button>
    </main>
  );
}
`;

function site(extra: Record<string, string> = {}, connected = true): Map<string, string> {
  const files = new Map(
    Object.entries({
      'site.json': JSON.stringify({
        name: 'Studio',
        locale: 'en',
        pages: [
          { path: '/', file: 'src/pages/Home.tsx', title: 'Home' },
          { path: '/bookings', file: 'src/pages/Bookings.tsx', title: 'Bookings', render: 'app' },
        ],
      }),
      'theme.json': JSON.stringify(THEME_PRESETS[0]!.theme),
      'src/Layout.tsx':
        'export default function Layout({ children }) {\n  return <div>{children}</div>;\n}\n',
      'src/pages/Home.tsx': 'export default function Home() {\n  return <h1>Hello</h1>;\n}\n',
      'src/pages/Bookings.tsx': BOOKINGS,
      ...(connected ? { [BACKEND_CONFIG_PATH]: backendConfigFile(REF, KEY) } : {}),
      ...extra,
    }),
  );
  syncScaffold(files);
  return files;
}

const builder = new SiteBuildService();
const problems = async (files: Map<string, string>) => {
  const build = await builder.build(files);
  return { ok: build.ok, text: build.diagnostics.map((d) => `${d.file}: ${d.message}`).join('\n') };
};

const fn = (body: string) => ({ 'supabase/functions/send-reminder/index.ts': body });

describe('a site on its owner’s Supabase (EXTERNAL-BACKEND-PLAN EB3)', () => {
  it('builds, renders without a network and types the tables', async () => {
    const build = await builder.build(site({ 'src/lib/database.types.ts': TYPES }));
    expect(build.diagnostics).toEqual([]);
    expect(build.warnings).toEqual([]);
    expect(build.pages['/bookings']).toContain('Signed out');
    expect(build.pages['/bookings']).toContain('Loading');
  }, 60_000);

  it('builds before there are tables, and says so for a table that is not there', async () => {
    const empty = `import { supabase } from '@/lib/supabase';
export default function Bookings() {
  return <button onClick={() => supabase.auth.signInWithOtp({ email: 'a@b.co' })}>Sign in</button>;
}
`;
    expect(await problems(site({ 'src/pages/Bookings.tsx': empty }))).toEqual({
      ok: true,
      text: '',
    });
    const wrong = await builder.build(
      site({
        'src/lib/database.types.ts': TYPES,
        'src/pages/Bookings.tsx': BOOKINGS.replaceAll("from('bookings')", "from('reservations')"),
      }),
    );
    expect(wrong.warnings.map((w) => w.message).join()).toContain('reservations');
  }, 60_000);

  it('keeps functions beside the site, held to nothing but the secret-key rule', async () => {
    const code = `import { withSupabase } from 'npm:@supabase/server@1';
export default { fetch: withSupabase({ auth: 'user' }, async () => {
  const key = Deno.env.get('RESEND_API_KEY');
  await fetch('https://api.resend.com/emails', { headers: { Authorization: key } });
  return new Response('ok');
}) };
`;
    const built = await builder.build(site(fn(code)));
    expect(built.diagnostics).toEqual([]);
    expect(built.js).not.toContain('RESEND_API_KEY');
    const leaked = await problems(site(fn(`const key = 'sb_secret_${'a1'.repeat(12)}';\n`)));
    expect(leaked.ok).toBe(false);
    expect(leaked.text).toContain('secret key');
    expect(leaked.text).not.toContain('a1a1');
  }, 60_000);

  it('refuses the client on a static page, and any other way to a backend', async () => {
    const home = `import { supabase } from '@/lib/supabase';
export default function Home() {
  return <button onClick={() => supabase.auth.signOut()}>Out</button>;
}
`;
    const misplaced = await problems(site({ 'src/pages/Home.tsx': home }));
    expect(misplaced).toMatchObject({ ok: false });
    expect(misplaced.text).toContain('"render": "app"');
    expect(misplaced.text).toContain('src/pages/Home.tsx');
    // The Layout is around app pages too, so it may.
    const layout = `import { supabase } from '@/lib/supabase';
export default function Layout({ children }) {
  return <div onClick={() => supabase.auth.signOut()}>{children}</div>;
}
`;
    expect(await problems(site({ 'src/Layout.tsx': layout }))).toMatchObject({ ok: true });
    for (const code of [
      "import Stripe from 'stripe';\nexport default () => <p>{String(Stripe)}</p>;\n",
      "export default () => <button onClick={() => fetch('/x')}>Go</button>;\n",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one build at a time
      const refused = await problems(site({ 'src/pages/Bookings.tsx': code }));
      expect(refused).toMatchObject({ ok: false });
      expect(refused.text).toContain('supabase.functions.invoke');
    }
  }, 60_000);

  it('is not open to a project that has no Supabase', async () => {
    const refused = await problems(
      site(
        {
          'src/pages/Bookings.tsx':
            "import { createClient } from '@supabase/supabase-js';\nexport default () => <p>{String(createClient)}</p>;\n",
        },
        false,
      ),
    );
    expect(refused.text).toContain('already has a database');
  }, 60_000);

  it('loads the client on app pages only, and opens the page to that one project', async () => {
    const input = {
      siteUrl: 'https://example.test',
      publishedAt: new Date('2026-12-21T00:00:00Z'),
      formEndpoint: '/_forms/contact',
      siteSettings: FIXTURE_SETTINGS,
      assets: FIXTURE_ASSETS,
    };
    const result = await renderCodeSite(builder, { ...input, files: site() });
    const body = (path: string) => result.files.find((file) => file.path === path)?.body ?? '';
    const order = [...body('bookings/index.html').matchAll(/_assets\/([a-z-]+)\./g)].map(
      ([, name]) => name,
    );
    expect(order).toEqual(['app-runtime', 'supabase', 'app-code']);
    expect(body('index.html')).not.toContain('_assets/supabase');
    expect(
      result.files.some((file) => /^_assets\/supabase\.[0-9a-f]{16}\.js$/.test(file.path)),
    ).toBe(true);
    const csp = buildCsp(result.cspHashes, 'https://assets.example.test');
    expect(csp).toContain(
      `connect-src 'self' https://${REF}.supabase.co wss://${REF}.supabase.co;`,
    );
    expect(csp).toContain(`media-src 'self' https://${REF}.supabase.co;`);
    expect(csp).not.toMatch(/\*\.supabase/);

    // Connected, but no page uses it yet: nothing extra to download.
    const unused = await renderCodeSite(builder, {
      ...input,
      files: site({ 'src/pages/Bookings.tsx': 'export default () => <p>Soon</p>;\n' }),
    });
    expect(unused.files.some((file) => file.path.includes('supabase'))).toBe(false);
    const evil = { ...result.cspHashes, supabase: 'evil.example/; script-src *' };
    expect(buildCsp(evil, 'https://assets.example.test')).not.toContain('evil');
  }, 60_000);
});
