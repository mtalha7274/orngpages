import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** `pnpm eval:chat` (B9.8.2): the eval scenarios against the real Grok model, on the same throwaway
 * Postgres + Redis containers as the integration tests. Costs real money; run by hand, nightly, and on any
 * prompt or tool-description change. */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    environment: 'node',
    include: ['test/evals/**/*.eval.ts'],
    globalSetup: ['test/integration/setup.ts'],
    fileParallelism: false,
    testTimeout: 60 * 60_000,
    hookTimeout: 120_000,
  },
});
