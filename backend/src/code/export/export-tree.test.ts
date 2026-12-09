import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { transformSync } from 'esbuild';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { sectionsToCode } from '../convert/sections-to-code';
import { syncScaffold } from '../scaffold';
import {
  consumeLink,
  EXPORT_CACHE_BUCKET,
  EXPORT_LINK_TTL_SECONDS,
  exportCacheKey,
  linkRedisKey,
  storeLink,
} from './export-links';
import { exportTree, type ExportTreeOptions, swapTailwindImport } from './export-tree';
import { findImageRefs, ownAssetKey } from './images';
import { PRERENDER_SCRIPT } from './templates';
import { isSafeEntryName, zipTree } from './zip';

/** CODE-EXPORT-PLAN CE8.1, CE8.7: the exported tree and the download's security checks. */

const PROJECT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const VERSION = '33333333-3333-4333-8333-333333333333';
const ASSETS = 'https://assets.example.com';
const OWN = `${ASSETS}/assets/${PROJECT}/aaaa-1/hero.webp`;

const sameBytes = async () => new Uint8Array([1, 2, 3]);
const kit = { files: { 'orngpages/site-kit/index.js': 'export {};\n' } };
const options = (extra: Partial<ExportTreeOptions> = {}): ExportTreeOptions => ({
  projectId: PROJECT,
  formEndpoint: `https://app.example.com/api/v1/forms/${PROJECT}`,
  assetsBaseUrl: ASSETS,
  kit,
  ...extra,
});

let site: Map<string, string>;

beforeAll(async () => {
  site = new Map(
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
  syncScaffold(site);
  site.set('src/components/.gitkeep', '');
  site.set(
    'src/sections/Photos.tsx',
    [
      'export default function Photos() {',
      '  return (<div>',
      `    <img src="${OWN}" alt="" />`,
      `    <img src="${ASSETS}/assets/${OTHER}/bbbb/secret.webp" alt="" />`,
      `    <img src="${ASSETS}/assets/${PROJECT}/../${OTHER}/cccc/x.webp" alt="" />`,
      `    <img src="${ASSETS}/assets/${PROJECT}/%2e%2e/dddd/y.webp" alt="" />`,
      '    <img src="https://images.pexels.com/photos/1/p.jpeg" alt="" />',
      '  </div>);',
      '}',
    ].join('\n'),
  );
}, 60_000);

describe('exportTree (CE8.1)', () => {
  it('is deterministic: the same input gives the same tree and the same zip bytes', async () => {
    const first = await exportTree(site, options({ readAsset: sameBytes }));
    const second = await exportTree(
      new Map([...site].toReversed()),
      options({ readAsset: sameBytes }),
    );
    expect([...first.files.keys()]).toEqual([...second.files.keys()]);
    expect(first.files).toEqual(second.files);
    expect(zipTree(first.files, 'my-site')).toEqual(zipTree(second.files, 'my-site'));
  });

  it('generates the scaffold, theme, kit and host files, and drops folder markers', async () => {
    const { files } = await exportTree(site, options());
    const expected = [
      'package.json',
      'vite.config.ts',
      'src/main.tsx',
      'src/App.tsx',
      'src/entry-server.tsx',
      'scripts/prerender.mjs',
      'src/orngpages/theme.css',
      'src/orngpages/tailwind.css',
      'src/orngpages/config.ts',
      'orngpages/site-kit/index.js',
      'README.md',
      '.gitignore',
      '.env.example',
      '.nvmrc',
      'netlify.toml',
      'public/_headers',
      'public/favicon.svg',
    ];
    expect(expected.filter((path) => !files.has(path))).toEqual([]);
    expect([...files.keys()].some((path) => path.endsWith('.gitkeep'))).toBe(false);
    expect(files.get('src/orngpages/theme.css')).toContain('--c-primary');
    expect(files.get('src/orngpages/theme.css')).toContain('--primary: var(--c-primary)');
    expect(files.get('src/orngpages/config.ts')).toContain(`/api/v1/forms/${PROJECT}`);
    expect(String(files.get('package.json'))).toContain(
      '"@orngpages/site-kit": "file:./orngpages/site-kit"',
    );
  });

  it('generates code that parses', async () => {
    const { files } = await exportTree(site, options());
    const failures = [...files]
      .filter(
        ([path, content]) =>
          /\.(?:tsx?|mjs)$/.test(path) &&
          typeof content === 'string' &&
          !path.startsWith('src/sections/'),
      )
      .flatMap(([path, content]) => {
        try {
          transformSync(content as string, {
            loader: path.endsWith('.mjs') ? 'js' : path.endsWith('.tsx') ? 'tsx' : 'ts',
            format: 'esm',
          });
          return [];
        } catch {
          return [path];
        }
      });
    expect(failures).toEqual([]);
  });

  it('swaps only the Tailwind import line in src/styles.css (CE2.2)', async () => {
    expect(swapTailwindImport('@import "tailwindcss";\n.a{color:red}')).toBe(
      '@import "./orngpages/tailwind.css";\n.a{color:red}',
    );
    expect(
      swapTailwindImport('@tailwind base;\n@tailwind components;\n@tailwind utilities;\n.b{}'),
    ).toBe('@import "./orngpages/tailwind.css";\n\n\n.b{}');
    const { files } = await exportTree(site, options());
    expect(files.get('src/styles.css')).toContain('@import "./orngpages/tailwind.css";');
    expect(files.get('src/styles.css')).not.toMatch(/@import\s+["']tailwindcss["']/);
    expect(files.get('src/main.tsx')).toContain("import '@orngpages/site-kit/styles.css';");
  });

  it('keeps a plain-CSS site without Tailwind', async () => {
    const plain = new Map(site);
    plain.set('src/styles.css', '.hero { color: red; }\n');
    const { files } = await exportTree(plain, options());
    expect(files.has('src/orngpages/tailwind.css')).toBe(false);
    expect(files.get('src/styles.css')).toBe('.hero { color: red; }\n');
    expect(files.get('src/main.tsx')).toContain("import '@orngpages/site-kit/base.css';");
    expect(String(files.get('package.json'))).not.toContain('tailwindcss');
  });

  it("bundles only this project's images and rewrites their links (CE2.6, CE8.7)", async () => {
    const readAsset = vi.fn<(key: string) => Promise<Uint8Array>>(
      async () => new Uint8Array([9, 9, 9]),
    );
    const { files, images } = await exportTree(site, options({ readAsset }));
    expect(readAsset.mock.calls.map(([key]) => key)).toEqual([
      `assets/${PROJECT}/aaaa-1/hero.webp`,
    ]);
    expect(files.get('public/images/aaaa-1-hero.webp')).toEqual(new Uint8Array([9, 9, 9]));
    const photos = String(files.get('src/sections/Photos.tsx'));
    expect(photos).toContain('src="/images/aaaa-1-hero.webp"');
    expect(photos).toContain(`${ASSETS}/assets/${OTHER}/bbbb/secret.webp`);
    expect(photos).toContain('https://images.pexels.com/photos/1/p.jpeg');
    expect(images).toMatchObject({ referenced: 1, bundled: 1, withinLimit: true, foreign: 3 });
  });

  it('refuses asset keys outside the project folder or with ..', () => {
    expect(ownAssetKey(`assets/${PROJECT}/a1/x.webp`, PROJECT)).toBe(`assets/${PROJECT}/a1/x.webp`);
    expect(ownAssetKey(`assets/${OTHER}/a1/x.webp`, PROJECT)).toBeNull();
    expect(ownAssetKey(`assets/${PROJECT}/../${OTHER}/a/x.webp`, PROJECT)).toBeNull();
    expect(ownAssetKey(`assets/${PROJECT}/%2e%2e/a/x.webp`, PROJECT)).toBeNull();
    expect(ownAssetKey(`assets/${PROJECT}/a1/b/x.webp`, PROJECT)).toBeNull();
    expect(ownAssetKey(`assets/${PROJECT}/a1/..%2fx.webp`, PROJECT)).toBeNull();
    expect(ownAssetKey(`sites/${PROJECT}/a1/x.webp`, PROJECT)).toBeNull();
    const refs = findImageRefs(site, ASSETS, PROJECT);
    expect(refs.filter((ref) => ref.key).map((ref) => ref.key)).toEqual([
      `assets/${PROJECT}/aaaa-1/hero.webp`,
    ]);
  });

  it('keeps every link when the images are over the limit', async () => {
    const { files, images } = await exportTree(
      site,
      options({ readAsset: async () => new Uint8Array(20), imageLimitBytes: 10 }),
    );
    expect(images.withinLimit).toBe(false);
    expect([...files.keys()].some((path) => path.startsWith('public/images/'))).toBe(false);
    expect(files.get('src/sections/Photos.tsx')).toContain(OWN);
    expect(files.get('README.md')).toContain('too large to include');
  });

  it('lists record and app pages and leaves them out of the static build (CE2.5)', async () => {
    const app = new Map(site);
    const manifest = JSON.parse(app.get('site.json')!) as { pages: Record<string, unknown>[] };
    manifest.pages.push({
      path: '/account',
      file: 'src/pages/Home.tsx',
      title: 'Account',
      render: 'app',
    });
    app.set('site.json', JSON.stringify(manifest));
    app.set(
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
    const { outsidePages, files } = await exportTree(app, options());
    expect(outsidePages).toContain('/account');
    expect(files.get('src/entry-server.tsx')).not.toContain('"/account"');
    expect(files.get('README.md')).toContain('`/account`');
    expect(outsidePages).toContain('/shop/:slug');
    expect(files.get('README.md')).toContain('`/shop/:slug`');
  });

  it('never carries a secret or .env file (CE2.8)', async () => {
    const risky = new Map(site);
    risky.set('.env', 'SECRET=1');
    risky.set('.env.production', 'SECRET=1');
    risky.set('src/.env.ts', 'export const x = 1;');
    risky.set('../escape.tsx', 'x');
    const { files } = await exportTree(risky, options());
    const paths = [...files.keys()];
    expect(paths.filter((path) => /(^|\/)\.env(?!\.example$)/.test(path))).toEqual([]);
    expect(paths.every(isSafeEntryName)).toBe(true);
  });

  it('lists secret names in .env.example, sorted, never a value (CE6.2)', async () => {
    const { files } = await exportTree(
      site,
      options({
        secretNames: ['MAILER_TOKEN', 'API_KEY', 'stripe_key', 'BAD\nLEAK=sk_live_123', 'API_KEY'],
      }),
    );
    const env = files.get('.env.example') as string;
    const lines = env.split('\n').filter((line) => /^[A-Z_]+=/.test(line));
    expect(lines.slice(-2)).toEqual(['API_KEY=', 'MAILER_TOKEN=']);
    expect(env).not.toContain('stripe_key');
    expect([...files.values()].some((content) => String(content).includes('sk_live_123'))).toBe(
      false,
    );
    expect(files.get('README.md')).toContain('Secrets stay on');
    const plain = await exportTree(site, options());
    expect(plain.files.get('.env.example')).not.toContain('MAILER_TOKEN');
  });
});

describe('zip and cache safety (CE8.7)', () => {
  it('accepts only safe zip entry names', () => {
    expect(
      ['../x', '/etc/passwd', 'a/../b', 'a\\b', 'a//b', '', 'a/./b'].filter(isSafeEntryName),
    ).toEqual([]);
    expect(isSafeEntryName('public/images/a-1.webp')).toBe(true);
    expect(() => zipTree(new Map([['../evil.txt', 'x']]), 'site')).toThrow(/Unsafe path/);
  });

  it('keeps the download cache in the private bucket, never under the public assets', () => {
    expect(EXPORT_CACHE_BUCKET).toBe('sites');
    const key = exportCacheKey(PROJECT, VERSION);
    expect(key.startsWith(`sites/${PROJECT}/_exports/`)).toBe(true);
    expect(key.startsWith('assets/')).toBe(false);
    expect(() => exportCacheKey('../x', VERSION)).toThrow(/UUIDs/);
    expect(() => exportCacheKey(PROJECT, 'v1/../../x')).toThrow(/UUIDs/);
  });
});

/** Redis's `set … EX` and `getdel`, with a clock. */
function fakeRedis() {
  const values = new Map<string, { value: string; expires: number }>();
  let now = 0;
  return {
    tick: (seconds: number) => {
      now += seconds;
    },
    set: vi.fn<(key: string, value: string, mode: 'EX', seconds: number) => Promise<string>>(
      async (key, value, _mode, seconds) => {
        values.set(key, { value, expires: now + seconds });
        return 'OK';
      },
    ),
    getdel: async (key: string) => {
      const entry = values.get(key);
      values.delete(key);
      return entry && entry.expires > now ? entry.value : null;
    },
    keys: () => [...values.keys()],
  };
}

describe('one-time download links (CE3.3, CE8.7)', () => {
  const grant = {
    userId: 'u1',
    projectId: PROJECT,
    versionId: VERSION,
    cacheKey: exportCacheKey(PROJECT, VERSION),
    fileName: 'site-2026-11-05.zip',
  };

  it('works once', async () => {
    const redis = fakeRedis();
    const token = await storeLink(redis, grant);
    expect(redis.set).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      'EX',
      EXPORT_LINK_TTL_SECONDS,
    );
    // Only the token's hash is stored.
    expect(redis.keys()).toEqual([linkRedisKey(token)]);
    expect(redis.keys()[0]).not.toContain(token);
    expect(await consumeLink(redis, token)).toMatchObject({ versionId: VERSION, userId: 'u1' });
    expect(await consumeLink(redis, token)).toBeNull();
  });

  it('expires after two minutes, and refuses malformed tokens', async () => {
    const redis = fakeRedis();
    const token = await storeLink(redis, grant);
    redis.tick(EXPORT_LINK_TTL_SECONDS + 1);
    expect(await consumeLink(redis, token)).toBeNull();
    expect(await consumeLink(redis, '../../etc')).toBeNull();
  });
});

describe('prerender script (CE2.4)', () => {
  it('is valid JavaScript', () => {
    const dir = mkdtempSync(join(tmpdir(), 'export-prerender-'));
    try {
      writeFileSync(join(dir, 'prerender.mjs'), PRERENDER_SCRIPT);
      expect(() =>
        execFileSync(process.execPath, ['--check', join(dir, 'prerender.mjs')]),
      ).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
