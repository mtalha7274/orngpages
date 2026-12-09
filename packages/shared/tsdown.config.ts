import { defineConfig } from 'tsdown';

// This package has no Node types (it ships to browsers); the config reaches Node through `globalThis`.
const node = (
  globalThis as {
    process?: {
      argv: string[];
      getBuiltinModule(id: 'node:fs'): { existsSync(path: string): boolean };
    };
  }
).process;

export default defineConfig({
  // Separate entries so bundlers that only need one slice avoid pulling in the others: the preview iframe has
  // no use for agent schemas, and the dashboard shell doesn't need onboarding-only data eagerly (F0.6.2 budgets).
  entry: [
    'src/index.ts',
    'src/assets/index.ts',
    'src/assistant/index.ts',
    'src/agent/index.ts',
    'src/contacts/index.ts',
    'src/publish/index.ts',
    'src/domains/index.ts',
    'src/plans/index.ts',
    'src/billing/index.ts',
    'src/admin/index.ts',
    'src/app/index.ts',
    'src/theme/presets.ts',
    'src/intake/suggestions.ts',
    'src/intake/labels.ts',
    'src/tools/index.ts',
    'src/mcp/index.ts',
    // OPEN-SOURCE-PLAN OS3.7.3: `billing` is the hosted product's, absent from the public repo.
  ].filter((entry) => node?.getBuiltinModule('node:fs').existsSync(entry) ?? true),
  format: ['esm', 'cjs'],
  dts: true,
  // In watch mode (`./run.sh dev`) cleaning raced the two formats and could leave `dist` without its `.cjs`
  // files, which the backend loads: the api then died on boot. Old chunks left behind in dev are harmless.
  clean: !node?.argv.includes('--watch'),
});
