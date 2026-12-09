import { existsSync } from 'node:fs';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** Unit tests only — no Docker/Testcontainers. `vitest.integration.config.ts` covers the rest (B1.8.1). */
export default defineConfig({
  // SWC emits the decorator metadata Nest's dependency injection relies on.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    // OPEN-SOURCE-PLAN OS1.3.8: the hosted product's env keys (`src/cloud/config/cloud-env.ts`), when it's here.
    setupFiles: existsSync('src/cloud/config/test-setup.ts')
      ? ['src/cloud/config/test-setup.ts']
      : [],
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
