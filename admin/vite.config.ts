import { dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, searchForWorkspaceRoot, type UserConfig } from 'vite';

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const repoRoot = fromHere('..');

/**
 * OPEN-SOURCE-PLAN OS3.6.1: an edition that lives outside this package. Its own Vite config calls `adminConfig` with
 * it; this package's config is the self-hosted admin.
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
  const stylesheet = fromHere('./src/styles.css');
  return {
    name: 'edition-sources',
    enforce: 'pre',
    transform: (code, id) =>
      id.split('?')[0] === stylesheet ? `${code}\n@source ${JSON.stringify(folder)};\n` : undefined,
  };
}

function portFromOrigin(origin: string | undefined, fallback: number): number {
  try {
    const port = origin ? new URL(origin).port : '';
    return port ? Number(port) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * ADMIN-PLAN A1.5: the operator dashboard, on its own origin (`ADMIN_URL`: localhost:5174 in dev,
 * admin.<domain> in prod). Mode `dev`/`prod` reads the root .env.<mode>, so `./run.sh dev|prod` points it at that
 * stack's API. `/api` is proxied so the admin session cookie stays first-party.
 */
export function adminConfig(mode: string, edition?: EditionOptions): UserConfig {
  const editionFolder = edition && dirname(edition.entry);
  const rootEnv = loadEnv(mode, repoRoot, '');
  const port = portFromOrigin(rootEnv.ADMIN_URL, 5174);
  const proxy = {
    '/api': { target: rootEnv.API_URL || 'http://localhost:3000', changeOrigin: true },
  };
  return {
    root: fromHere('.'),
    plugins: [...(editionFolder ? [editionSources(editionFolder)] : []), react(), tailwindcss()],
    resolve: {
      alias: {
        '@edition': edition?.entry ?? fromHere('./src/edition/self-hosted.ts'),
        '@': fromHere('./src'),
      },
      dedupe: ['react', 'react-dom', 'react-router', '@tanstack/react-query'],
    },
    server: {
      port,
      strictPort: true,
      proxy,
      ...(editionFolder && {
        fs: { allow: [searchForWorkspaceRoot(editionFolder), fromHere('..')] },
      }),
    },
    preview: { port, strictPort: true, proxy },
    build: {
      sourcemap: 'hidden',
      outDir: edition?.outDir ?? fromHere('./dist'),
      emptyOutDir: true,
    },
  };
}

export default defineConfig(({ mode }) => adminConfig(mode));
