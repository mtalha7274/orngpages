import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default defineConfig((configEnv) =>
  mergeConfig(viteConfig(configEnv), {
    define: {
      // Deterministic values so tests never depend on a local root .env.
      'import.meta.env.VITE_ROOT_DOMAIN': JSON.stringify('lvh.me'),
      'import.meta.env.VITE_SITES_PORT': JSON.stringify('3001'),
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      // OPEN-SOURCE-PLAN OS1.3.7: a self-hosted run is the public repo's: the hosted pages' tests aren't in it.
      exclude:
        process.env.ORNGPAGES_EDITION === 'self-hosted'
          ? ['**/node_modules/**', 'src/cloud/**']
          : ['**/node_modules/**'],
      restoreMocks: true,
      // `pnpm test` runs every package's tests at once; under that load a lazy route or a 200-row table can take a
      // few seconds, which isn't a failure.
      testTimeout: 15_000,
      expect: { poll: { timeout: 3000 } },
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/components/ui/**', 'src/test/**', 'src/**/*.test.{ts,tsx}'],
      },
    },
  }),
);
