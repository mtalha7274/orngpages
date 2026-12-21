/**
 * CODE-EXPORT-PLAN CE2.3: the exact versions an exported project installs, the same ones our own build uses. No lockfile
 * ships (we never run `npm install` on our side), so exact pins stand in for one. `pins.test.ts` fails when an
 * installed version in this repo moves, so these never drift from what the live site is built with.
 */
export const EXPORT_DEPENDENCIES = {
  react: '19.3.0',
  'react-dom': '19.3.0',
  'lucide-react': '1.45.0',
  // What the kit's `cn`, `cva` and `Slot` come from (left out of the kit bundle so their types stay exact).
  cn: '0.3.0',
  'class-variance-authority': '0.7.1',
  '@radix-ui/react-slot': '1.3.3',
} as const;

/** EXTERNAL-BACKEND-PLAN EB3.6: only a project on its owner's Supabase installs it. */
export const SUPABASE_JS_VERSION = '2.120.1';

export const EXPORT_DEV_DEPENDENCIES = {
  vite: '8.3.5',
  '@vitejs/plugin-react': '6.1.1',
  '@tailwindcss/vite': '4.3.3',
  tailwindcss: '4.3.3',
  typescript: '7.0.2',
  '@types/react': '19.3.0',
  '@types/react-dom': '19.3.0',
} as const;

/** `.nvmrc` and `engines`: the Node line our servers run. */
export const EXPORT_NODE_VERSION = '24';
