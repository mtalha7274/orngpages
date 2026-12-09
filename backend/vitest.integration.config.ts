import { existsSync } from 'node:fs';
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
    // OPEN-SOURCE-PLAN OS1.3.8: the hosted product's env keys (`src/cloud/config/cloud-env.ts`), when it's here.
    setupFiles: existsSync('src/cloud/config/test-setup.ts')
      ? ['src/cloud/config/test-setup.ts']
      : [],
    environment: 'node',
    // OPEN-SOURCE-PLAN OS3.7.3: the hosted product's own in test/cloud/ (the private repo only).
    include: ['test/integration/**/*.test.ts', 'test/cloud/integration/**/*.test.ts'],
    globalSetup: ['test/integration/setup.ts'],
    // Integration tests share one DB; run files in the same worker to keep truncation-between-files honest.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
