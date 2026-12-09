import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * Integration/e2e tests (B1.8.1): real Postgres + Redis via Testcontainers (test/integration/setup.ts),
 * so these need Docker and are excluded from the fast `pnpm test` unit run.
 */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    environment: 'node',
    include: ['test/integration/**/*.test.ts'],
    globalSetup: ['test/integration/setup.ts'],
    // Integration tests share one DB; run files in the same worker to keep truncation-between-files honest.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
