// MARKETING-SEO-PLAN MS2.1: after `vite build`, writes the public pages as real HTML (plus robots.txt, sitemap.xml,
// llms.txt and pricing.md) into dist, and moves the app shell to dist/app.html. The work is in
// src/cloud/prerender/render.tsx; this file only sets up a browser-like global scope, loads it through Vite and writes files.
// Usage: node scripts/prerender.mjs [mode]   (mode picks the root .env.<mode> for APP_URL; default prod)
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer, loadEnv } from 'vite';

const frontendDir = fileURLToPath(new URL('..', import.meta.url));
const distDir = join(frontendDir, 'dist');
const mode = process.argv[2] ?? 'prod';

// OPEN-SOURCE-PLAN OS1.3.7: the public pages are the hosted product's marketing site; a self-hosted dashboard has none.
if (
  !existsSync(join(frontendDir, 'src/cloud/prerender/render.tsx')) ||
  process.env.ORNGPAGES_EDITION === 'self-hosted'
) {
  console.log('prerender: skipped (self-hosted dashboard, no public pages)');
  process.exit(0);
}

const appUrl = process.env.APP_URL ?? loadEnv(mode, join(frontendDir, '..'), '').APP_URL;
if (!appUrl) {
  console.error(`prerender: APP_URL is missing (root .env.${mode})`);
  process.exit(1);
}
const origin = new URL(appUrl).origin;

// Page modules may touch the browser while they load or render (storage, media queries); give them a quiet one.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: `${origin}/` });
for (const key of [
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'HTMLElement',
  'Node',
  'getComputedStyle',
]) {
  Object.defineProperty(globalThis, key, {
    value: dom.window[key],
    configurable: true,
    writable: true,
  });
}
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
dom.window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = dom.window.matchMedia;

const vite = await createServer({
  root: frontendDir,
  mode,
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});
let failed = false;
try {
  const { buildSite } = await vite.ssrLoadModule('/src/cloud/prerender/render.tsx');
  const shell = readFileSync(join(distDir, 'index.html'), 'utf8');
  const today = new Date().toISOString().slice(0, 10);
  // The public pages' heading fonts, preloaded so the first paint uses them (MARKETING-SEO-PLAN MS2.7).
  const assets = readdirSync(join(distDir, 'assets'));
  const font = (pattern) => {
    const found = assets.filter((name) => pattern.test(name));
    if (found.length !== 1) {
      throw new Error(
        `Expected one font matching ${pattern} in dist/assets, found ${found.length}`,
      );
    }
    return `/assets/${found[0]}`;
  };
  const fonts = {
    sans: font(/^bricolage-grotesque-latin-wght-normal-[\w-]+\.woff2$/),
    accent: font(/^instrument-serif-latin-400-italic-[\w-]+\.woff2$/),
  };
  const files = await buildSite(shell, origin, today, fonts);
  for (const [path, content] of Object.entries(files)) {
    const target = join(distDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  console.log(`prerender: ${Object.keys(files).length} files for ${origin}`);
} catch (error) {
  failed = true;
  console.error('prerender failed:', error);
} finally {
  await vite.close();
}
// Vite and jsdom leave handles open; the work is done.
process.exit(failed ? 1 : 0);
