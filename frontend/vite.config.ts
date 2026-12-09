import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** OPEN-SOURCE-PLAN OS1.3.7: the hosted dashboard when `src/cloud/` is there, else the core's
 * (`ORNGPAGES_EDITION=self-hosted` forces it, to try a self-hosted dashboard from this repo). */
function editionEntry(): string {
  const cloud = fromHere('./src/cloud/edition.tsx');
  return existsSync(cloud) && process.env.ORNGPAGES_EDITION !== 'self-hosted'
    ? cloud
    : fromHere('./src/edition/self-hosted.ts');
}

function portFromOrigin(origin: string | undefined, fallback: number): number {
  if (!origin) return fallback;
  try {
    const port = new URL(origin).port;
    if (port) return Number(port);
  } catch {
    // fall through
  }
  return fallback;
}

/** The product name from its one home (`packages/shared/src/brand`), read as text so this config stays plain. */
const PRODUCT_NAME =
  /PRODUCT_NAME = '([^']+)'/.exec(
    readFileSync(fromHere('../packages/shared/src/brand/index.ts'), 'utf8'),
  )?.[1] ?? 'Website builder';

/** EXPERIENCE-PLAN U5.3: the installable app (web app manifest), and the product name in index.html. */
function appManifest(): Plugin {
  const manifest = JSON.stringify({
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f4f4f2',
    theme_color: '#ffffff',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  });
  return {
    name: 'app-manifest',
    transformIndexHtml: (html) => html.replaceAll('%PRODUCT_NAME%', PRODUCT_NAME),
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(manifest);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Mode is `dev` or `prod`, so this reads the shared root .env.<mode>. Only whitelisted keys reach the bundle.
  const rootEnv = loadEnv(mode, repoRoot, '');
  const appPort = portFromOrigin(rootEnv.APP_URL, 5173);
  // Same-origin API keeps the refresh cookie first-party. No buffering, so SSE streams pass through.
  const api = rootEnv.API_URL || 'http://localhost:3000';
  const proxy = {
    '/api': { target: api, changeOrigin: true },
    // MCP-SERVER-PLAN 4.1: the MCP endpoint and its discovery documents live on the app's own address (as in production,
    // where Caddy sends them to the api). Origin is kept, so the MCP endpoint's Origin check sees the browser's.
    '/mcp': { target: api },
    '/.well-known/oauth-': { target: api },
  };

  return {
    plugins: [react(), tailwindcss(), appManifest()],
    resolve: {
      alias: { '@edition': editionEntry(), '@': fromHere('./src') },
    },
    define: {
      'import.meta.env.VITE_ROOT_DOMAIN': JSON.stringify(rootEnv.ROOT_DOMAIN ?? ''),
      'import.meta.env.VITE_SITES_PORT': JSON.stringify(rootEnv.SITES_PORT_PUBLIC ?? ''),
      // ORNGBOT-APP-PLAN: where `/assistant` sends people now that OrngBot is its own app.
      'import.meta.env.VITE_ASSISTANT_APP_URL': JSON.stringify(
        rootEnv.ASSISTANT_APP_URL || 'http://localhost:5177',
      ),
      // Sentry release: set SENTRY_RELEASE in CI (falls back to the commit SHA).
      'import.meta.env.VITE_RELEASE': JSON.stringify(
        process.env.SENTRY_RELEASE ?? process.env.GITHUB_SHA ?? 'dev',
      ),
    },
    server: { port: appPort, strictPort: true, proxy },
    preview: { port: appPort, strictPort: true, proxy },
    build: {
      sourcemap: 'hidden',
      rolldownOptions: {
        input: { main: fromHere('./index.html') },
      },
    },
  };
});
