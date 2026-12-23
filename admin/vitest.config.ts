import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default defineConfig((configEnv) =>
  mergeConfig(viteConfig(configEnv), {
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      exclude: ['**/node_modules/**'],
      restoreMocks: true,
      // `pnpm test` runs every package's tests at once: slow then isn't broken.
      testTimeout: 15_000,
    },
  }),
);
