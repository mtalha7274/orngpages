import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME, SERVICE_ICONS, SOCIAL_NETWORKS } from '@repo/shared';
import { SITE_CSS } from '@repo/site-components/server';
import { INTERACTIVE_CSS, KIT_COMPAT_CSS, MOTION_CSS, TEXT_FIT_CSS } from '../build/tailwind';
import { loadKitExportBundle, siteComponentsDir } from '../build/vendor';
import { SITE_KIT_VERSION } from '../scaffold';

/**
 * CODE-EXPORT-PLAN CE2.1: `@orngpages/site-kit` as a local package inside the export (`orngpages/site-kit/`, a `file:`
 * dependency), so the project installs from npm alone. It declares no dependencies: React and the rest resolve from
 * the project's own `node_modules` (exact pins there), so npm never installs a second React inside the kit. `react`, `lucide-react`, `cn`, `cva` and Radix's `Slot` come
 * from the project's own `node_modules`; `@repo/shared` and `simple-icons` are bundled in.
 */

export const KIT_DIR = 'orngpages/site-kit';

const union = (values: readonly string[]) =>
  values.map((value) => JSON.stringify(value)).join(' | ');

/** What the kit's declarations import from our private packages, written out (CE2.11: nothing private ships). */
const PRIVATE_TYPES: Record<string, string> = {
  KitRecord: 'type KitRecord = { id: string } & Record<string, unknown>;',
  KitAppData:
    'interface KitAppData {\n  currency: string;\n  collections: Record<string, KitRecord[]>;\n  relations: Record<string, Record<string, string>>;\n  slugFields: Record<string, string>;\n}',
  ServiceIcon: `type ServiceIcon = ${union(SERVICE_ICONS)};`,
  SocialNetwork: `type SocialNetwork = ${union(SOCIAL_NETWORKS)};`,
  SiteManifest:
    '/** `site.json`. */\ninterface SiteManifest {\n  name: string;\n  locale?: string;\n  pages: ReadonlyArray<{ path: string; file: string; title: string; description?: string; inNav?: boolean; navLabel?: string; [key: string]: unknown }>;\n}',
  AppUser: 'interface AppUser {\n  id: string;\n  email: string;\n  role: string;\n}',
  AppQuery:
    'interface AppQuery {\n  where?: Record<string, string | number | boolean | null>;\n  limit?: number;\n  offset?: number;\n  sort?: string;\n}',
};

function localNames(list: string): string[] {
  return list
    .split(',')
    .map((part) => part.trim().replace(/^type\s+/, ''))
    .filter(Boolean)
    .map((part) =>
      part
        .split(/\s+as\s+/)
        .at(-1)!
        .trim(),
    );
}

function declare(names: string[], declared: Set<string>): string {
  return names
    .filter((name) => !declared.has(name) && declared.add(name))
    .map((name) => PRIVATE_TYPES[name] ?? `type ${name} = any;`)
    .join('\n');
}

/**
 * The kit's declarations from the package build (`dist/kit/index.d.mts`), made standalone: chunk and `@repo/*`
 * imports become the types written out above. Null when the result still points somewhere it can't reach.
 */
export function standaloneDeclarations(source: string): string | null {
  const declared = new Set<string>();
  const out = source
    .replaceAll(/^import "[^"]+";\n?/gm, '')
    .replaceAll(
      /^import \{([^}]*)\} from "(\.\.?\/[^"]+|@repo\/[^"]+)";$/gm,
      (_match, list: string) => declare(localNames(list), declared),
    )
    .replaceAll(/^\/\/#(?:end)?region.*\n?/gm, '');
  return /from "(?:\.\.?\/|@repo\/)/.test(out) ? null : out;
}

/** The names the bundle exports (its closing `export { … }`). */
export function bundleExportNames(js: string): string[] {
  const block = [...js.matchAll(/export\s*\{([^}]*)\}/g)].at(-1)?.[1] ?? '';
  return localNames(block.replaceAll(/\b\w+\s+as\s+/g, '')).toSorted();
}

/** Typed `any` per export: only when the package's declarations aren't there (a dev tree before its first build). */
function fallbackDeclarations(js: string): string {
  return `${bundleExportNames(js)
    .map((name) => `export declare const ${name}: any;`)
    .join('\n')}\nexport type VariantProps<T> = any;\n`;
}

function kitDeclarations(js: string): string {
  const dist = join(siteComponentsDir(), 'dist/kit/index.d.mts');
  const standalone = existsSync(dist) ? standaloneDeclarations(readFileSync(dist, 'utf8')) : null;
  return standalone ?? fallbackDeclarations(js);
}

const LICENSE = `MIT License

Copyright (c) 2026 ${PRODUCT_NAME}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
`;

const NOTICES = `# Third-party notices

\`index.js\` bundles:

| Package | Licence |
|---|---|
| simple-icons (the WhatsApp and social icons) | CC0-1.0 |

The project installs these from npm (see its \`package.json\`):

| Package | Licence |
|---|---|
| react, react-dom | MIT |
| lucide-react | ISC |
| cn | MIT |
| class-variance-authority | Apache-2.0 |
| @radix-ui/react-slot | MIT |
`;

function packageJson(): string {
  return `${JSON.stringify(
    {
      name: '@orngpages/site-kit',
      version: SITE_KIT_VERSION,
      description: `The components ${PRODUCT_NAME} sites are built with.`,
      license: 'MIT',
      type: 'module',
      sideEffects: ['*.css'],
      main: './index.js',
      module: './index.js',
      types: './index.d.ts',
      exports: {
        '.': { types: './index.d.ts', default: './index.js' },
        './styles.css': './styles.css',
        './base.css': './base.css',
      },
    },
    null,
    2,
  )}\n`;
}

/** The kit's CSS, as the live build adds it: in the `components` layer for Tailwind sites (utilities win). */
export const KIT_STYLES_CSS = `@layer components {\n${SITE_CSS}${KIT_COMPAT_CSS}${TEXT_FIT_CSS}${MOTION_CSS}${INTERACTIVE_CSS}\n}\n`;
/** Plain-CSS sites: the base styles alone, unlayered, before the theme and the site's own CSS. */
export const KIT_BASE_CSS = `${SITE_CSS}\n`;

export interface KitExportFiles {
  /** Paths relative to the project root (`orngpages/site-kit/…`). */
  files: Record<string, string>;
}

/** The kit's files for an export: built once per process. */
export async function loadKitExport(): Promise<KitExportFiles> {
  const js = await loadKitExportBundle();
  return {
    files: {
      [`${KIT_DIR}/package.json`]: packageJson(),
      [`${KIT_DIR}/index.js`]: js,
      [`${KIT_DIR}/index.d.ts`]: kitDeclarations(js),
      [`${KIT_DIR}/styles.css`]: KIT_STYLES_CSS,
      [`${KIT_DIR}/base.css`]: KIT_BASE_CSS,
      [`${KIT_DIR}/LICENSE`]: LICENSE,
      [`${KIT_DIR}/THIRD_PARTY_NOTICES.md`]: NOTICES,
    },
  };
}
