import { existsSync } from 'node:fs';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** `pnpm eval:chat` (B9.8.2): the eval scenarios against the real Grok model, on the same throwaway
 * Postgres + Redis containers as the integration tests. Costs real money; run by hand, nightly, and on any
 * prompt or tool-description change. */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    // OPEN-SOURCE-PLAN OS1.3.8: the hosted product's env keys (`src/cloud/config/cloud-env.ts`), when it's here.
    setupFiles: existsSync('src/cloud/config/test-setup.ts')
      ? ['src/cloud/config/test-setup.ts']
      : [],
    environment: 'node',
    include: ['test/evals/**/*.eval.ts', 'test/cloud/evals/**/*.eval.ts'],
    globalSetup: ['test/integration/setup.ts'],
    fileParallelism: false,
    testTimeout: 60 * 60_000,
    hookTimeout: 120_000,
  },
});
