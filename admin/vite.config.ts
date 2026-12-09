import { existsSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** OPEN-SOURCE-PLAN OS1.3: the hosted admin when `src/cloud/` is there, else the core's
 * (`ORNGPAGES_EDITION=self-hosted` forces it, to try a self-hosted admin from this repo). */
function editionEntry(): string {
  const cloud = fileURLToPath(new URL('./src/cloud/edition.tsx', import.meta.url));
  return existsSync(cloud) && process.env.ORNGPAGES_EDITION !== 'self-hosted'
    ? cloud
    : fileURLToPath(new URL('./src/edition/self-hosted.ts', import.meta.url));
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
export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, repoRoot, '');
  const port = portFromOrigin(rootEnv.ADMIN_URL, 5174);
  const proxy = {
    '/api': { target: rootEnv.API_URL || 'http://localhost:3000', changeOrigin: true },
  };
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@edition': editionEntry(),
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: { port, strictPort: true, proxy },
    preview: { port, strictPort: true, proxy },
    build: { sourcemap: 'hidden' },
  };
});
