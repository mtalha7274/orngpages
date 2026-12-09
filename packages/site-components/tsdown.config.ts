import { defineConfig } from 'tsdown';
import { writeDistCss, writeGeneratedAssets } from './scripts/build-assets.mjs';

// Keep the inlined CSS and runtime strings in sync with their sources before compiling.
await writeGeneratedAssets();

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'server/index': 'src/server/index.ts',
    'runtime/index': 'src/runtime/index.ts',
    'fixtures/index': 'src/fixtures/index.ts',
    'kit/index': 'src/kit/index.tsx',
    'kit/render': 'src/kit/render.tsx',
  },
  format: ['esm', 'cjs'],
  dts: true,
  // Declarations for the shipped code only; test helpers are not part of the package API.
  tsconfig: 'tsconfig.build.json',
  // In watch mode (`./run.sh dev`) cleaning raced the two formats and could leave `dist` without its `.cjs`
  // files, which the backend loads: the api then died on boot. Old chunks left behind in dev are harmless.
  clean: !(globalThis as { process?: { argv: string[] } }).process?.argv.includes('--watch'),
  external: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/server', /^node:/],
  onSuccess: writeDistCss,
});
