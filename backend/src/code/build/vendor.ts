import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

/** The pinned runtime every code site runs on (CODE-SITE-PLAN C1.3): React, `@orngpages/site-kit` and the page
 * renderer. `server` is evaluated in the prerender isolate; `browser` also carries the preview agent. */
export interface VendorBundles {
  server: string;
  browser: string;
  browserHash: string;
  /** PREVIEW-PLAN V1.3: the select/edit tools for the real-URL preview, added to server-rendered pages. */
  attach: string;
  /** In the attach script's URL, so a new build is a new address and browsers never run a stale copy. */
  attachHash: string;
  /** DYNAMIC-SITES-PLAN DY3.2: React, React DOM's client and the store islands, for pages with an island. */
  islands: string;
  /** In its file name (`/_assets/store-islands.<hash>.js`). */
  islandsHash: string;
  app: string;
  appHash: string;
}

/** EXTERNAL-BACKEND-PLAN EB3.2: the Supabase client as its own file, loaded only by app pages of a site that uses it. */
export interface SupabaseBundle {
  js: string;
  /** In its file name (`/_assets/supabase.<hash>.js`). */
  hash: string;
}

/** DY3.2: where pages load the islands bundle from (a file of each deployment, served by `sites`). */
export function islandsAssetPath(hash: string): string {
  return `_assets/store-islands.${hash}.js`;
}

export function siteComponentsDir(): string {
  let dir = dirname(require.resolve('@repo/site-components'));
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error('Could not locate @repo/site-components');
    }
    dir = parent;
  }
  return dir;
}

async function bundle(
  root: string,
  entry: string,
  platform: 'neutral' | 'browser' = 'neutral',
): Promise<string> {
  const result = await build({
    entryPoints: [join(root, entry)],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'iife',
    platform,
    target: 'es2022',
    mainFields: ['module', 'main'],
    conditions: ['development', 'import'],
    alias: { 'react-dom/server': 'react-dom/server.browser' },
    define: { 'process.env.NODE_ENV': '"production"' },
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  return result.outputFiles[0]!.text;
}

/** The bundles, by their file name in the package's `dist/kit`. */
const VENDOR_ENTRIES = {
  'app-browser.js': 'src/kit/app-browser.tsx',
  'vendor-server.js': 'src/kit/vendor-server.ts',
  'vendor-browser.js': 'src/kit/vendor-browser.ts',
  'preview-attach.js': 'src/kit/preview-attach.ts',
  'store-islands.js': 'src/kit/store/islands-browser.tsx',
  'supabase-browser.js': 'src/kit/supabase-browser.ts',
} as const;
/** Packages that ship a separate browser build. */
const BROWSER_ENTRIES: ReadonlySet<string> = new Set(['supabase-browser.js']);

const platformOf = (file: string) => (BROWSER_ENTRIES.has(file) ? 'browser' : 'neutral');

/** CODE-EXPORT-PLAN CE2.1: what the exported kit leaves to the project's own `node_modules` (pinned in its
 * `package.json`). Everything else, `@repo/shared` and `simple-icons` included, is bundled in. */
export const KIT_EXPORT_EXTERNAL = [
  'react',
  'react-dom',
  'react/*',
  'react-dom/*',
  'lucide-react',
  'cn',
  'class-variance-authority',
  '@radix-ui/react-slot',
] as const;
const KIT_EXPORT_FILE = 'export/index.js';

/** CE2.1: `@orngpages/site-kit` as a readable ES module for exported projects (not minified, no comments). */
async function bundleKitExport(root: string): Promise<string> {
  const result = await build({
    entryPoints: [join(root, 'src/kit/index.tsx')],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    mainFields: ['module', 'main'],
    conditions: ['development', 'import'],
    external: [...KIT_EXPORT_EXTERNAL],
    define: { 'process.env.NODE_ENV': '"production"' },
    jsx: 'automatic',
    minifySyntax: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  return result.outputFiles[0]!.text;
}

/** Writes the bundles into `@repo/site-components/dist/kit`, where production reads them (the deployed package
 * ships `dist` only). Run at image build time, after the packages are built: `node dist/scripts/build-vendor-bundles.js`. */
export async function writeVendorBundles(): Promise<string[]> {
  const root = siteComponentsDir();
  mkdirSync(join(root, 'dist/kit/export'), { recursive: true });
  const written = await Promise.all(
    Object.entries(VENDOR_ENTRIES).map(async ([file, entry]) => {
      writeFileSync(join(root, 'dist/kit', file), await bundle(root, entry, platformOf(file)));
      return join(root, 'dist/kit', file);
    }),
  );
  writeFileSync(join(root, 'dist/kit', KIT_EXPORT_FILE), await bundleKitExport(root));
  return [...written, join(root, 'dist/kit', KIT_EXPORT_FILE)];
}

let cachedKitExport: Promise<string> | null = null;

/** CE2.1: the exported kit's `index.js`, once per process: from source in development, prebuilt otherwise. */
export function loadKitExportBundle(): Promise<string> {
  cachedKitExport ??= (async () => {
    const root = siteComponentsDir();
    return existsSync(join(root, 'src/kit/index.tsx'))
      ? bundleKitExport(root)
      : readFileSync(join(root, 'dist/kit', KIT_EXPORT_FILE), 'utf8');
  })();
  cachedKitExport.catch(() => {
    cachedKitExport = null;
  });
  return cachedKitExport;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

let cached: Promise<VendorBundles> | null = null;
let cachedApp: Promise<{ app: string; appHash: string }> | null = null;

/** Built once per process: from source in development, from the package's prebuilt `dist/kit` otherwise. */
export function loadVendorBundles(interactive = false): Promise<VendorBundles> {
  cached ??= (async () => {
    const root = siteComponentsDir();
    const fromSource = existsSync(join(root, 'src/kit/vendor-server.ts'));
    const [server, browser, attach, islands] = fromSource
      ? await Promise.all([
          bundle(root, VENDOR_ENTRIES['vendor-server.js']),
          bundle(root, VENDOR_ENTRIES['vendor-browser.js']),
          bundle(root, VENDOR_ENTRIES['preview-attach.js']),
          bundle(root, VENDOR_ENTRIES['store-islands.js']),
        ])
      : [
          readFileSync(join(root, 'dist/kit/vendor-server.js'), 'utf8'),
          readFileSync(join(root, 'dist/kit/vendor-browser.js'), 'utf8'),
          readFileSync(join(root, 'dist/kit/preview-attach.js'), 'utf8'),
          readFileSync(join(root, 'dist/kit/store-islands.js'), 'utf8'),
        ];
    return {
      server,
      browser,
      browserHash: hash(browser),
      attach,
      attachHash: hash(attach),
      islands,
      islandsHash: hash(islands),
      app: '',
      appHash: '',
    };
  })();
  cached.catch(() => {
    cached = null;
  });
  if (!interactive) return cached;
  cachedApp ??= (async () => {
    const root = siteComponentsDir();
    const app = existsSync(join(root, 'src/kit/app-browser.tsx'))
      ? await bundle(root, VENDOR_ENTRIES['app-browser.js'])
      : readFileSync(join(root, 'dist/kit/app-browser.js'), 'utf8');
    return { app, appHash: hash(app) };
  })();
  cachedApp.catch(() => {
    cachedApp = null;
  });
  return Promise.all([cached, cachedApp]).then(([base, app]) => ({ ...base, ...app }));
}

let cachedSupabase: Promise<SupabaseBundle> | null = null;

/** EB3.2: built once per process, only when a site with a Supabase backend is rendered. */
export function loadSupabaseBundle(): Promise<SupabaseBundle> {
  cachedSupabase ??= (async () => {
    const root = siteComponentsDir();
    const entry = VENDOR_ENTRIES['supabase-browser.js'];
    const js = existsSync(join(root, entry))
      ? await bundle(root, entry, 'browser')
      : readFileSync(join(root, 'dist/kit/supabase-browser.js'), 'utf8');
    return { js, hash: hash(js) };
  })();
  cachedSupabase.catch(() => {
    cachedSupabase = null;
  });
  return cachedSupabase;
}
