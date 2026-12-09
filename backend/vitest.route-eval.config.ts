import { existsSync } from 'node:fs';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** `pnpm ai:route-eval` (CHAT-BUILDER-PLAN Y1.6): the routing test set through the word rules and the real router
 * model. Costs real money (about 1 cent a run): run it by hand when the rules, the router prompt or the utility model
 * change. No database or Docker needed. */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  oxc: false,
  test: {
    // OPEN-SOURCE-PLAN OS1.3.8: the hosted product's env keys (`src/cloud/config/cloud-env.ts`), when it's here.
    setupFiles: existsSync('src/cloud/config/test-setup.ts')
      ? ['src/cloud/config/test-setup.ts']
      : [],
    environment: 'node',
    include: ['test/evals/routing.eval.ts'],
    testTimeout: 15 * 60_000,
  },
});
