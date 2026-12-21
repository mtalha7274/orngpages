import { execSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BACKEND_CONFIG_PATH, backendConfigFile } from '@repo/shared/backend';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { describe, expect, it } from 'vitest';
import { sectionsToCode } from '../convert/sections-to-code';
import { syncScaffold } from '../scaffold';
import { exportTree } from './export-tree';

/**
 * CODE-EXPORT-PLAN CE8.2: the export really builds. Exports a Tailwind and a plain-CSS fixture site to a temporary
 * folder and runs `npm install && npm run build` (network: npm's registry), then checks every page rendered and the
 * CSS carries the theme. Off by default; CI turns it on with `EXPORT_BUILD_CHECK=1`. `EXPORT_BUILD_KEEP=1` keeps the
 * folders and prints them.
 * The app fixture adds a `render: "app"` page and a collection page: both are listed and left out of the build.
 * TODO CE8.2: the visual diff against our own render (Playwright, 2%).
 */

const enabled = process.env.EXPORT_BUILD_CHECK === '1';
const PROJECT = '11111111-1111-4111-8111-111111111111';

async function fixture(plain: boolean): Promise<Map<string, string>> {
  const files = new Map(
    Object.entries(
      await sectionsToCode(
        {
          theme: THEME_PRESETS[0]!.theme,
          siteSettings: FIXTURE_SETTINGS,
          seo: {},
          sections: DEMO_PAGE_SECTIONS,
          assets: FIXTURE_ASSETS,
        },
        2026,
      ),
    ),
  );
  if (plain) {
    files.set('src/styles.css', '.hero-extra { letter-spacing: 0.01em; }\n');
  }
  return files;
}

/** A site with an app page (`/account`, kit hooks) and a collection page (`/shop/:slug`). */
async function appFixture(): Promise<Map<string, string>> {
  const files = await fixture(false);
  const manifest = JSON.parse(files.get('site.json')!) as { pages: Record<string, unknown>[] };
  manifest.pages.push({
    path: '/account',
    file: 'src/pages/Account.tsx',
    title: 'Account',
    render: 'app',
  });
  files.set('site.json', JSON.stringify(manifest, null, 2));
  files.set(
    'src/pages/Account.tsx',
    [
      "import { SignIn, useAuth, useRecords } from '@orngpages/site-kit';",
      '',
      'export default function Account() {',
      '  const auth = useAuth();',
      "  const orders = useRecords('products');",
      '  if (!auth.user) return <SignIn />;',
      '  return <p>{orders.records?.length ?? 0} products</p>;',
      '}',
      '',
    ].join('\n'),
  );
  files.set(
    'app/schema.json',
    JSON.stringify({
      collections: {
        products: {
          label: 'Products',
          fields: { name: { type: 'text', label: 'Name' } },
          pages: { path: '/shop/:slug', file: 'src/pages/Home.tsx' },
        },
      },
    }),
  );
  return files;
}

/** EB3.6: an app on its owner's Supabase: a page, one with a changing address, a function and a change that ran. */
async function supabaseFixture(): Promise<Map<string, string>> {
  const files = await fixture(false);
  const manifest = JSON.parse(files.get('site.json')!) as { pages: Record<string, unknown>[] };
  manifest.pages.push(
    { path: '/bookings', file: 'src/pages/Bookings.tsx', title: 'Bookings', render: 'app' },
    { path: '/bookings/:id', file: 'src/pages/Bookings.tsx', title: 'Booking', render: 'app' },
  );
  files.set('site.json', JSON.stringify(manifest, null, 2));
  files.set(
    BACKEND_CONFIG_PATH,
    backendConfigFile('abcdefghijklmnopqrst', `sb_publishable_${'0a'.repeat(8)}`),
  );
  files.set(
    'src/pages/Bookings.tsx',
    [
      "import { useEffect, useState } from 'react';",
      "import { supabase } from '@/lib/supabase';",
      '',
      'export default function Bookings() {',
      '  const [email, setEmail] = useState<string | null>(null);',
      '  useEffect(() => {',
      '    const { data } = supabase.auth.onAuthStateChange((_event, session) => setEmail(session?.user.email ?? null));',
      '    return () => data.subscription.unsubscribe();',
      '  }, []);',
      "  return <p>{email ?? 'Signed out'}</p>;",
      '}',
      '',
    ].join('\n'),
  );
  files.set('supabase/functions/hello/index.ts', "Deno.serve(() => new Response('hi'));\n");
  files.set('supabase/migrations/20261221120000_bookings.sql', 'select 1;\n');
  syncScaffold(files);
  return files;
}

describe.skipIf(!enabled)('exported project builds (CE8.2)', () => {
  it.each([
    ['tailwind', false],
    ['plain css', true],
  ])(
    '%s',
    async (_name, plain) => {
      const files = await fixture(plain);
      const { files: tree } = await exportTree(files, {
        projectId: PROJECT,
        formEndpoint: `https://app.example.com/api/v1/forms/${PROJECT}`,
        assetsBaseUrl: 'https://assets.example.com',
      });
      const dir = mkdtempSync(join(tmpdir(), 'orngpages-export-'));
      try {
        for (const [path, content] of tree) {
          mkdirSync(dirname(join(dir, path)), { recursive: true });
          writeFileSync(join(dir, path), content);
        }
        writeFileSync(join(dir, '.env'), 'SITE_URL=https://example.com\n');
        execSync('npm install --no-audit --no-fund && npm run build', {
          cwd: dir,
          stdio: 'inherit',
        });
        const manifest = JSON.parse(files.get('site.json')!) as { pages: { path: string }[] };
        const expected = [
          ...manifest.pages.map((page) =>
            page.path === '/' ? 'index.html' : `${page.path.slice(1)}/index.html`,
          ),
          '404.html',
          'thank-you/index.html',
          'sitemap.xml',
          'robots.txt',
          '_headers',
        ];
        expect(expected.filter((file) => !existsSync(join(dir, 'dist', file)))).toEqual([]);
        const css = readdirSync(join(dir, 'dist/assets'))
          .filter((file) => file.endsWith('.css'))
          .map((file) => readFileSync(join(dir, 'dist/assets', file), 'utf8'))
          .join('');
        expect(css).toContain('--c-primary');
        const home = readFileSync(join(dir, 'dist/index.html'), 'utf8');
        expect(home).toContain('<link rel="canonical" href="https://example.com/"/>');
        expect(home).not.toContain('<script');
      } finally {
        if (process.env.EXPORT_BUILD_KEEP === '1') {
          console.log(`Export kept in ${dir}`);
        } else {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    },
    600_000,
  );

  it('app', async () => {
    const files = await appFixture();
    const { files: tree, outsidePages } = await exportTree(files, {
      projectId: PROJECT,
      formEndpoint: `https://app.example.com/api/v1/forms/${PROJECT}`,
      assetsBaseUrl: 'https://assets.example.com',
    });
    expect(outsidePages).toEqual(expect.arrayContaining(['/account', '/shop/:slug']));
    const dir = mkdtempSync(join(tmpdir(), 'orngpages-export-'));
    try {
      for (const [path, content] of tree) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      writeFileSync(join(dir, '.env'), 'SITE_URL=https://example.com\n');
      execSync('npm install --no-audit --no-fund && npm run build', {
        cwd: dir,
        stdio: 'inherit',
      });
      const manifest = JSON.parse(files.get('site.json')!) as {
        pages: { path: string; render?: string }[];
      };
      const statics = manifest.pages.filter((page) => page.render !== 'app');
      const expected = statics.map((page) =>
        page.path === '/' ? 'index.html' : `${page.path.slice(1)}/index.html`,
      );
      expect(expected.filter((file) => !existsSync(join(dir, 'dist', file)))).toEqual([]);
      // Listed in the README, left out of the build.
      expect(existsSync(join(dir, 'dist/account/index.html'))).toBe(false);
      expect(existsSync(join(dir, 'dist/shop'))).toBe(false);
      const readme = readFileSync(join(dir, 'README.md'), 'utf8');
      expect(readme).toContain('`/account`');
      expect(readme).toContain('`/shop/:slug`');
      expect(readFileSync(join(dir, 'dist/sitemap.xml'), 'utf8')).not.toContain('/account');
      const css = readdirSync(join(dir, 'dist/assets'))
        .filter((file) => file.endsWith('.css'))
        .map((file) => readFileSync(join(dir, 'dist/assets', file), 'utf8'))
        .join('');
      expect(css).toContain('--c-primary');
    } finally {
      if (process.env.EXPORT_BUILD_KEEP === '1') {
        console.log(`Export kept in ${dir}`);
      } else {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }, 600_000);

  it('app on its owner’s Supabase (EB3.6)', async () => {
    const { files: tree, outsidePages } = await exportTree(await supabaseFixture(), {
      projectId: PROJECT,
      formEndpoint: `https://app.example.com/api/v1/forms/${PROJECT}`,
      assetsBaseUrl: 'https://assets.example.com',
    });
    expect(outsidePages).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), 'orngpages-export-'));
    try {
      for (const [path, content] of tree) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      writeFileSync(join(dir, '.env'), 'SITE_URL=https://example.com\n');
      execSync('npm install --no-audit --no-fund && npm run typecheck && npm run build', {
        cwd: dir,
        stdio: 'inherit',
      });
      const read = (file: string) => readFileSync(join(dir, 'dist', file), 'utf8');
      const script = /<script type="module" src="\/(assets\/[^"]+\.js)"><\/script>/;
      const page = read('bookings/index.html');
      expect(page).toContain('<div id="root">');
      expect(read(script.exec(page)![1]!)).toContain('abcdefghijklmnopqrst.supabase.co');
      expect(read('index.html')).not.toContain('<script');
      expect(read('_redirects')).toBe('/bookings/:id /app-page-1/ 200\n');
      expect(read('app-page-1/index.html')).toMatch(script);
      expect(read('_headers')).toContain('wss://abcdefghijklmnopqrst.supabase.co');
      expect(read('sitemap.xml')).not.toContain('bookings');
    } finally {
      if (process.env.EXPORT_BUILD_KEEP === '1') {
        console.log(`Export kept in ${dir}`);
      } else {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }, 600_000);
});
