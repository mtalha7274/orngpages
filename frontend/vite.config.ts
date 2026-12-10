import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, searchForWorkspaceRoot, type UserConfig } from 'vite';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * OPEN-SOURCE-PLAN OS3.6.1: an edition that lives outside this package. Its own Vite config calls `dashboardConfig`
 * with it; this package's config is the self-hosted dashboard.
 */
export interface EditionOptions {
  /** The edition module `@edition` resolves to (an absolute path); its folder is served and scanned for Tailwind
   * classes, and resolves React and the router from here, so there is one copy of each. */
  entry: string;
  /** Where the build goes (an absolute path). */
  outDir: string;
}

/** Tailwind scans this package; the edition's folder is added with `@source` on the stylesheet. */
function editionSources(folder: string): Plugin {
  const stylesheet = fromHere('./src/styles/globals.css');
  return {
    name: 'edition-sources',
    enforce: 'pre',
    transform: (code, id) =>
      id.split('?')[0] === stylesheet ? `${code}\n@source ${JSON.stringify(folder)};\n` : undefined,
  };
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

export function dashboardConfig(mode: string, edition?: EditionOptions): UserConfig {
  const editionFolder = edition && dirname(edition.entry);
  // Mode is `dev` or `prod`, so this reads the shared root .env.<mode>. Only whitelisted keys reach the bundle.
  const rootEnv = loadEnv(mode, repoRoot, '');
  const appPort = portFromOrigin(rootEnv.APP_URL, 5173);
  // Same-origin API keeps the refresh cookie first-party. No buffering, so SSE streams pass through.
  const api = rootEnv.API_URL || 'http://localhost:3000';
  const proxy = {
    // OPEN-SOURCE-PLAN OS5: `ws` for the Terminal's WebSocket (`/api/v1/projects/:id/terminal/tty/ws`).
    '/api': { target: api, changeOrigin: true, ws: true },
    // MCP-SERVER-PLAN 4.1: the MCP endpoint and its discovery documents live on the app's own address (as in production,
    // where Caddy sends them to the api). Origin is kept, so the MCP endpoint's Origin check sees the browser's.
    '/mcp': { target: api },
    '/.well-known/oauth-': { target: api },
  };

  return {
    root: fromHere('.'),
    plugins: [
      ...(editionFolder ? [editionSources(editionFolder)] : []),
      react(),
      tailwindcss(),
      appManifest(),
    ],
    resolve: {
      alias: {
        '@edition': edition?.entry ?? fromHere('./src/edition/self-hosted.ts'),
        '@': fromHere('./src'),
      },
      dedupe: ['react', 'react-dom', 'react-router', '@tanstack/react-query'],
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
    server: {
      port: appPort,
      strictPort: true,
      proxy,
      ...(editionFolder && {
        fs: { allow: [searchForWorkspaceRoot(editionFolder), fromHere('..')] },
      }),
    },
    preview: { port: appPort, strictPort: true, proxy },
    build: {
      sourcemap: 'hidden',
      outDir: edition?.outDir ?? fromHere('./dist'),
      emptyOutDir: true,
      rolldownOptions: {
        input: { main: fromHere('./index.html') },
      },
    },
  };
}

export default defineConfig(({ mode }) => dashboardConfig(mode));
