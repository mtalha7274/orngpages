import {
  FOLDER_KEEP_FILE,
  isManagedPath,
  MANAGED_FILES,
  PRODUCT_NAME,
  SITE_MANIFEST_PATH,
  type SiteManifest,
  SiteManifestSchema,
  STYLES_PATH,
  type Theme,
  THEME_PATH,
  ThemeSchema,
} from '@repo/shared';
import {
  backendOf,
  isServerSidePath,
  SUPABASE_CLIENT_PATH,
  SUPABASE_MODULE,
  SUPABASE_TYPES_PATH,
  supabaseOrigin,
} from '@repo/shared/backend';
import { googleFontsUrl } from '@repo/site-components';
import { usesTailwind } from './build/tailwind';
import {
  EXPORT_DEPENDENCIES,
  EXPORT_DEV_DEPENDENCIES,
  EXPORT_NODE_VERSION,
  SUPABASE_JS_VERSION,
} from './export/pins';

/**
 * docs/archive/CODE-VIEW-PLAN.md D1.2, CODE-EXPORT-PLAN CE2.3: the standard Vite + React project around a site's own
 * files, as it runs on a developer's machine. The managed files are a pure function of `site.json`, `theme.json` and
 * `src/styles.css`, so regenerating one that didn't change is a no-op. Our build ignores them and keeps its own entry.
 * They import the generated `src/orngpages/` folder and the bundled kit, which only the export writes (`code/export`).
 */

// TODO Phase 2: editable package.json / vite.config only make sense with arbitrary npm packages, which the
// security model (CODE-SITE-PLAN §1.4) rules out for now.

/** Bumped with breaking kit changes; the exported kit's `package.json` carries it. */
export const SITE_KIT_VERSION = '0.2.0';

/** CE2.4: where the build's server-side bundle goes before the prerender reads it (git-ignored). */
export const SSR_OUT_DIR = '.orngpages-ssr';

const PACKAGE_NAME_RE = /[^a-z0-9-]+/g;

function packageName(manifest: SiteManifest | null): string {
  const name = (manifest?.name ?? 'site').toLowerCase().replace(PACKAGE_NAME_RE, '-');
  return name.replaceAll(/^-+|-+$/g, '') || 'site';
}

function readManifest(files: ReadonlyMap<string, string>): SiteManifest | null {
  try {
    return SiteManifestSchema.parse(JSON.parse(files.get(SITE_MANIFEST_PATH) ?? ''));
  } catch {
    return null;
  }
}

function readTheme(files: ReadonlyMap<string, string>): Theme | null {
  try {
    return ThemeSchema.parse(JSON.parse(files.get(THEME_PATH) ?? ''));
  } catch {
    return null;
  }
}

const HEADER = `// Managed by ${PRODUCT_NAME}: this file is generated and read-only.`;

/** `src/pages/Home.tsx` → `./pages/Home` (from `src/`). */
function pageImport(file: string): string {
  return `./${file.slice('src/'.length, -'.tsx'.length)}`;
}

function appSource(manifest: SiteManifest | null, supabase: boolean): string {
  const pages = manifest?.pages ?? [];
  const imports = pages.map(
    (page, index) => `import Page${index} from '${pageImport(page.file)}';`,
  );
  const routes = pages.map((page, index) => `  ${JSON.stringify(page.path)}: Page${index},`);
  return `${HEADER}
// It's rebuilt from site.json whenever the pages change: add or remove pages there (or ask the AI), not here.
import { SiteRoot } from '@orngpages/site-kit';
import type { ComponentType } from 'react';
import site from '../site.json';
import Layout from './Layout';
import { BASE_PATH, FORM_ENDPOINT } from './orngpages/config';
${imports.join('\n')}

const pages: Record<string, ComponentType> = {
${routes.join('\n')}
};

/** The page's path without the site's base path (\`/repo/services\` → \`/services\` on GitHub Pages). */
function currentPath(): string {
  const base = BASE_PATH.replace(/\\/+$/, '');
  const pathname = window.location.pathname;
  const inside = base && pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  return inside.replace(/\\/+$/, '') || '/';
}

${
  supabase
    ? `/** The page whose address has changing parts (\`/bookings/:id\`) and fits this path. */
function dynamicPage(path: string): string | undefined {
  return Object.keys(pages).find(
    (route) =>
      route.includes(':') && new RegExp(\`^\${route.replaceAll(/:[^/]+/g, '[^/]+')}$\`).test(path),
  );
}

`
    : ''
}export default function App() {
  const path = currentPath();
  const Page = pages[path] ?? ${supabase ? "pages[dynamicPage(path) ?? '/']" : "pages['/']"}!;
  return (
    <SiteRoot manifest={site} path={path} basePath={BASE_PATH} formEndpoint={FORM_ENDPOINT}>
      <Layout>
        <Page />
      </Layout>
    </SiteRoot>
  );
}
`;
}

/** The CSS in the live build's order (`site-build.service.ts`): a Tailwind site's own styles (which set the layer
 * order) before the kit's `components` layer; a plain site's kit base styles first, then the theme and its own CSS. */
function mainSource(files: ReadonlyMap<string, string>): string {
  const styles = usesTailwind(files)
    ? [
        "import './styles.css';",
        "import './orngpages/theme.css';",
        "import '@orngpages/site-kit/styles.css';",
      ]
    : [
        "import '@orngpages/site-kit/base.css';",
        "import './orngpages/theme.css';",
        ...(files.has(STYLES_PATH) ? ["import './styles.css';"] : []),
      ];
  return `${HEADER}
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
${styles.join('\n')}
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function indexHtml(manifest: SiteManifest | null, theme: Theme | null): string {
  const home = manifest?.pages.find((page) => page.path === '/');
  const title = escapeHtml(home?.title ?? manifest?.name ?? 'Site');
  const fonts = theme
    ? `
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="${escapeHtml(googleFontsUrl(theme))}" />`
    : '';
  return `<!doctype html>
<html lang="${escapeHtml(manifest?.locale ?? 'en')}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <link rel="icon" href="/favicon.svg" />${fonts}
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;
}

function packageJson(manifest: SiteManifest | null, tailwind: boolean, supabase: boolean): string {
  const dev: Record<string, string> = { ...EXPORT_DEV_DEPENDENCIES };
  if (!tailwind) {
    delete dev['@tailwindcss/vite'];
    delete dev.tailwindcss;
  }
  return `${JSON.stringify(
    {
      name: packageName(manifest),
      private: true,
      version: '0.0.0',
      type: 'module',
      engines: { node: `>=${EXPORT_NODE_VERSION}` },
      scripts: {
        dev: 'vite',
        // CE2.4: static HTML per page. The prerender runs the site's code under Node's permission model: it may read
        // the project and write `dist`, nothing else (no other files, child processes, workers or addons).
        build: `vite build && vite build --ssr src/entry-server.tsx --outDir ${SSR_OUT_DIR} && node --permission --allow-fs-read=. --allow-fs-write=./dist scripts/prerender.mjs`,
        preview: 'vite preview',
        typecheck: 'tsc --noEmit',
      },
      dependencies: {
        '@orngpages/site-kit': 'file:./orngpages/site-kit',
        ...(supabase ? { [SUPABASE_MODULE]: SUPABASE_JS_VERSION } : {}),
        ...EXPORT_DEPENDENCIES,
      },
      devDependencies: dev,
    },
    null,
    2,
  )}\n`;
}

function viteConfig(tailwind: boolean): string {
  return `${HEADER}
import { fileURLToPath, URL } from 'node:url';
${tailwind ? "import tailwindcss from '@tailwindcss/vite';\n" : ''}import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  // GitHub Pages and other hosts that serve the site under a folder: BASE_PATH=/repo/ in .env.
  const folder = (env.BASE_PATH ?? '').replace(/^\\/+|\\/+$/g, '');
  return {
    base: folder ? \`/\${folder}/\` : '/',
    plugins: [react()${tailwind ? ', tailwindcss()' : ''}],
    resolve: {
      // \`@/components/…\` is \`src/components/…\`, as in every shadcn/ui project.
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
      dedupe: ['react', 'react-dom'],
    },
    build: { manifest: true },
  };
});
`;
}

const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2022',
      lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      resolveJsonModule: true,
      isolatedModules: true,
      noEmit: true,
      skipLibCheck: true,
      // The same rules as the check every save passes: real mistakes, not missing annotations.
      strict: false,
      types: ['vite/client'],
      paths: { '@/*': ['./src/*'] },
    },
    include: ['src'],
  },
  null,
  2,
)}\n`;

/**
 * EXTERNAL-BACKEND-PLAN EB3.2: the client a Supabase project's code uses. Its key is the publishable one, made to be
 * public: the tables' access rules decide what each visitor can read and write. The client keeps the visitor signed in
 * and answers sign-in links on its own.
 */
function supabaseClientSource(ref: string, publishableKey: string): string {
  return `${HEADER}
// The project's own Supabase. This key is public by design: the access rules on each table protect the data.
import { createClient } from '${SUPABASE_MODULE}';
import type { Database } from './database.types';

export const supabase = createClient<Database>(
  '${supabaseOrigin(ref)}',
  '${publishableKey}',
);
`;
}

/** The types of a database without tables yet, in the shape Supabase generates them. */
export const EMPTY_DATABASE_TYPES = `${HEADER}
// It's rebuilt from the database after every change to it.
type Empty = { [name in never]: never };

export type Database = {
  public: {
    Tables: Empty;
    Views: Empty;
    Functions: Empty;
    Enums: Empty;
    CompositeTypes: Empty;
  };
};
`;

/** The managed files for a file tree, generated from its `site.json` (and `theme.json` for the fonts). */
export function scaffoldFiles(files: ReadonlyMap<string, string>): Record<string, string> {
  const manifest = readManifest(files);
  const tailwind = usesTailwind(files);
  const generated: Record<(typeof MANAGED_FILES)[number], string> = {
    'package.json': packageJson(manifest, tailwind, backendOf(files) !== null),
    'index.html': indexHtml(manifest, readTheme(files)),
    'vite.config.ts': viteConfig(tailwind),
    'tsconfig.json': TSCONFIG,
    'src/main.tsx': mainSource(files),
    'src/App.tsx': appSource(manifest, backendOf(files) !== null),
  };
  return generated;
}

export const README_PATH = 'README.md';

/** D4.3: the starting README (editable, so it's only written when a project is created). */
export function readmeTemplate(files: ReadonlyMap<string, string>): string {
  const manifest = readManifest(files);
  return `# ${manifest?.name ?? 'Website'}

This is the code of your website: a small React + TypeScript project. ${PRODUCT_NAME} builds and hosts it, and
The AI edits these same files when you ask it for changes.

## Folders

| Path | What it is |
|---|---|
| \`site.json\` | The pages: address, title, description, menu label. Add a page here (or ask the AI). |
| \`theme.json\` | Colours, fonts, corner radius and button style used across the site. |
| \`src/Layout.tsx\` | The header and footer shared by every page. |
| \`src/pages/\` | One file per page, listing the sections it shows. |
| \`src/sections/\` | One file per section (hero, services, contact…). Most edits happen here. |
| \`src/components/\` | Your own shared pieces. |
| \`src/styles.css\` | Your own CSS. |

Components from \`@orngpages/site-kit\` (\`LeadForm\`, \`Icon\`, \`Link\`…) are built in. Site code can import only
\`react\`, \`@orngpages/site-kit\` and its own files: no scripts, iframes or network requests.

## Managed files (🔒)

\`package.json\`, \`index.html\`, \`vite.config.ts\`, \`tsconfig.json\`, \`src/main.tsx\` and \`src/App.tsx\` are generated
by ${PRODUCT_NAME} and read-only. \`src/App.tsx\` is rebuilt from \`site.json\` whenever the pages change.

## Saving

Every save is checked first: the site is built and each page rendered. If something would break, nothing is
saved and the problems are listed with their file and line. Every change can be undone from History.
`;
}

/** Sets the managed files in place and drops `.gitkeep` from folders that hold something else (D2.3). */
export function syncScaffold(files: Map<string, string>): void {
  for (const [path, content] of Object.entries(scaffoldFiles(files))) {
    files.set(path, content);
  }
  const backend = backendOf(files);
  if (backend) {
    files.set(SUPABASE_CLIENT_PATH, supabaseClientSource(backend.ref, backend.publishableKey));
    if (!files.has(SUPABASE_TYPES_PATH)) files.set(SUPABASE_TYPES_PATH, EMPTY_DATABASE_TYPES);
  }
  for (const path of files.keys()) {
    if (!path.endsWith(`/${FOLDER_KEEP_FILE}`)) {
      continue;
    }
    const folder = path.slice(0, -FOLDER_KEEP_FILE.length);
    if ([...files.keys()].some((other) => other !== path && other.startsWith(folder))) {
      files.delete(path);
    }
  }
}

/** What the build compiles: the site's own code, without notes, folder markers, the managed scaffold
 * or the server side of a Supabase project. */
export function buildInputs(files: ReadonlyMap<string, string>): Map<string, string> {
  return new Map(
    [...files].filter(
      ([path]) =>
        !isManagedPath(path) &&
        !isServerSidePath(path) &&
        !path.endsWith('.md') &&
        !path.endsWith(`/${FOLDER_KEEP_FILE}`),
    ),
  );
}
