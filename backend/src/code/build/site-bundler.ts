import { posix } from 'node:path';
import {
  BACKEND_CONFIG_PATH,
  BackendConfigSchema,
  type BackendMode,
  backendModeOf,
  holdsSupabaseSecret,
  isServerSidePath,
  SUPABASE_CLIENT_PATH,
  SUPABASE_MODULE,
} from '@repo/shared/backend';
import {
  type CodeDiagnostic,
  FOLDER_KEEP_FILE,
  isCodeFilePath,
  isManagedPath,
  MAX_FILE_BYTES,
  MAX_SITE_FILES,
  SITE_MANIFEST_PATH,
  type SiteManifest,
  SiteManifestSchema,
  STYLES_PATH,
  type Theme,
  THEME_PATH,
  ThemeSchema,
} from '@repo/shared';
import {
  accessReportText,
  aiTaskCalls,
  APP_AI_PATH,
  AppAiSchema,
  AppAuthSchema,
  AppActionsSchema,
  ALLOWED_MODULES,
  type AppDefinition,
  APP_SCHEMA_PATH,
  APP_SETTINGS_PATH,
  AppSchemaSchema,
  AppSettingsSchema,
  bannedCode,
  DEFAULT_APP_SETTINGS,
  ICON_MODULE,
  importRefusal,
  runAccessTests,
} from '@repo/shared/app';
import { build, type Message, type Metafile, type Plugin } from 'esbuild';
import { buildInputs } from '../scaffold';
import { usesTailwind } from './tailwind';
import { iconModule, LUCIDE_DIR } from './icons';

/** Modules site code may import, and what it must never do: one list with the code store and the prompt (DY1.8). */
export { ALLOWED_MODULES };
const ALLOWED = new Set<string>(ALLOWED_MODULES);

function stripComments(source: string): string {
  return source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

function checkBanned(path: string, source: string, backend: BackendMode): CodeDiagnostic[] {
  const code = stripComments(source);
  return bannedCode(backend).flatMap(({ pattern, message }) => {
    const match = pattern.exec(code);
    return match ? [{ file: path, line: lineOf(code, match.index), column: null, message }] : [];
  });
}

function fromEsbuild(message: Message): CodeDiagnostic {
  return {
    file: message.location?.file.replace(/^\//, '').replace(/^site:/, '') ?? null,
    line: message.location?.line ?? null,
    column: message.location ? message.location.column + 1 : null,
    message: message.text,
  };
}

export interface BundleResult {
  ok: boolean;
  diagnostics: CodeDiagnostic[];
  manifest: SiteManifest | null;
  theme: Theme | null;
  /** DYNAMIC-SITES-PLAN DY1.1: `app/schema.json` and `app/settings.json`, when the site has either. */
  app: AppDefinition | null;
  /** DY1.6: who can see what, in plain words ("Anyone can see: Products…"); null without collections. */
  accessReport: string | null;
  js: string;
  /** The site's own CSS (imports + `src/styles.css`, which Tailwind sites compile separately), without kit or theme
   * CSS. */
  css: string;
}

function parseJsonFile<T>(
  files: ReadonlyMap<string, string>,
  path: string,
  parse: (
    value: unknown,
  ) =>
    | { success: true; data: T }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } },
  diagnostics: CodeDiagnostic[],
): T | null {
  const raw = files.get(path);
  if (raw === undefined) {
    diagnostics.push({ file: path, line: null, column: null, message: `${path} is missing` });
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    diagnostics.push({
      file: path,
      line: null,
      column: null,
      message: `Invalid JSON: ${(error as Error).message}`,
    });
    return null;
  }
  const result = parse(json);
  if (!result.success) {
    for (const issue of result.error.issues.slice(0, 5)) {
      diagnostics.push({
        file: path,
        line: null,
        column: null,
        message: `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`,
      });
    }
    return null;
  }
  return result.data;
}

/**
 * DY1.1: the app definition, when the site has `app/schema.json` or `app/settings.json` (settings default when only the
 * schema exists). Record pages must exist and must not take a path `site.json` already uses.
 */
function parseAppDefinition(
  files: ReadonlyMap<string, string>,
  manifest: SiteManifest | null,
  diagnostics: CodeDiagnostic[],
  backend: BackendMode,
): AppDefinition | null {
  const hasSchema = files.has(APP_SCHEMA_PATH);
  const hasSettings = files.has(APP_SETTINGS_PATH);
  const auth = files.has('app/auth.json')
    ? parseJsonFile(files, 'app/auth.json', (v) => AppAuthSchema.safeParse(v), diagnostics)
    : undefined;
  const actions = files.has('app/actions.json')
    ? parseJsonFile(files, 'app/actions.json', (v) => AppActionsSchema.safeParse(v), diagnostics)
    : undefined;
  // AI-KEYS-PLAN AK3.2: a site with only AI tasks (a plain website with one AI helper) still gets a definition.
  const ai = files.has(APP_AI_PATH)
    ? parseJsonFile(files, APP_AI_PATH, (v) => AppAiSchema.safeParse(v), diagnostics)
    : undefined;
  const code = [...files]
    .filter(([path]) => /^src\/.*\.[jt]sx?$/.test(path))
    .map(([, content]) => content)
    .join('\n');
  // AK3.8: every useAI('task') names a task in app/ai.json.
  const missingTasks = [...new Set(aiTaskCalls(code))].filter((name) => !ai?.tasks[name]);
  if (missingTasks.length > 0 && (ai || !files.has(APP_AI_PATH)))
    diagnostics.push({
      file: APP_AI_PATH,
      line: null,
      column: null,
      message: `useAI calls ${missingTasks.map((name) => `"${name}"`).join(', ')}, which app/ai.json doesn't declare. Add each task to app/ai.json (version 1, tasks: { name: { instructions, input, output } })`,
    });
  if (ai)
    for (const [name, task] of Object.entries(ai.tasks))
      if (task.access !== 'everyone' && !auth)
        diagnostics.push({
          file: APP_AI_PATH,
          line: null,
          column: null,
          message: `tasks.${name}.access: only signed-in visitors can call it, which needs app/auth.json; use "everyone" or add sign-in`,
        });
      else if (typeof task.access === 'object' && auth) {
        const unknown = task.access.roles.filter((role) => !auth.roles.includes(role));
        if (unknown.length > 0)
          diagnostics.push({
            file: APP_AI_PATH,
            line: null,
            column: null,
            message: `tasks.${name}.access.roles: ${unknown.join(', ')} ${unknown.length === 1 ? "isn't a role" : "aren't roles"} in app/auth.json (it has ${auth.roles.join(', ')})`,
          });
      }
  if (!hasSchema && !hasSettings && !auth && !actions && !ai) {
    return null;
  }
  const schema = hasSchema
    ? parseJsonFile(
        files,
        APP_SCHEMA_PATH,
        (value) => AppSchemaSchema.safeParse(value),
        diagnostics,
      )
    : null;
  const settings = hasSettings
    ? parseJsonFile(
        files,
        APP_SETTINGS_PATH,
        (value) => AppSettingsSchema.safeParse(value),
        diagnostics,
      )
    : DEFAULT_APP_SETTINGS;
  if ((hasSchema && !schema) || !settings) {
    return null;
  }
  const sitePaths = new Set(manifest?.pages.map((page) => page.path) ?? []);
  for (const [name, collection] of Object.entries(schema?.collections ?? {})) {
    if (!collection.pages) {
      continue;
    }
    if (!files.has(collection.pages.file)) {
      diagnostics.push({
        file: APP_SCHEMA_PATH,
        line: null,
        column: null,
        message: `collections.${name}.pages.file: ${collection.pages.file} doesn't exist`,
      });
    }
    if (sitePaths.has(collection.pages.path)) {
      diagnostics.push({
        file: APP_SCHEMA_PATH,
        line: null,
        column: null,
        message: `collections.${name}.pages.path: ${collection.pages.path} is already a page in site.json`,
      });
    }
  }
  if (manifest?.pages.some((page) => page.access && page.access !== 'public') && !auth)
    diagnostics.push({
      file: 'app/auth.json',
      line: null,
      column: null,
      // EB3: visitors' accounts are Supabase's there, so the page decides from the session.
      message:
        backend === 'supabase'
          ? `Leave "access" out of site.json in this project: sign-in is in its Supabase. The page itself checks the session (supabase.auth.getSession and onAuthStateChange) and shows sign-in when there is none; access rules on the tables protect the data`
          : 'Protected app pages require app/auth.json',
    });
  if (
    schema &&
    Object.values(schema.collections).some((collection) => collection.kind === 'user-data') &&
    !auth
  )
    diagnostics.push({
      file: 'app/auth.json',
      line: null,
      column: null,
      message: 'User-data collections require app/auth.json',
    });
  // DY1.6 (§4.3): generated access tests; a failure blocks the save and the publish like a build error.
  if (schema) {
    for (const failure of runAccessTests(schema).failures) {
      diagnostics.push({
        file: APP_SCHEMA_PATH,
        line: null,
        column: null,
        message: `collections.${failure.collection}${failure.field ? `.fields.${failure.field}` : ''}: ${failure.message}`,
      });
    }
  }
  if (actions && schema)
    for (const [name, action] of Object.entries(actions.actions)) {
      for (const step of Object.values(action.steps))
        if (step.collection && !schema.collections[step.collection])
          diagnostics.push({
            file: 'app/actions.json',
            line: null,
            column: null,
            message: `Action ${name}: unknown collection ${step.collection}`,
          });
    }
  return {
    schema,
    settings,
    ...(auth ? { auth } : {}),
    ...(actions ? { actions } : {}),
    ...(ai ? { ai } : {}),
  };
}

const EXTENSIONS = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];
const SRC_ALIAS = '@/';

function virtualFs(
  files: ReadonlyMap<string, string>,
  tailwind: boolean,
  backend: BackendMode,
): Plugin {
  return {
    name: 'orngpages-site',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, (args) => {
        if (ALLOWED.has(args.path) || (backend === 'supabase' && args.path === SUPABASE_MODULE)) {
          return { path: args.path, namespace: 'vendor' };
        }
        // BQ3.4: `lucide-react` is the icons the site imports, read from lucide's own files (bundled in the site).
        if (args.path === ICON_MODULE) {
          return { path: ICON_MODULE, namespace: 'icons' };
        }
        if (args.path.startsWith(LUCIDE_DIR)) {
          return { path: args.path, namespace: 'file' };
        }
        if (args.importer.startsWith(LUCIDE_DIR) && args.path.startsWith('.')) {
          return { path: posix.join(posix.dirname(args.importer), args.path), namespace: 'file' };
        }
        const refusal = importRefusal(args.path, backend);
        if (refusal) {
          return { errors: [{ text: refusal }] };
        }
        // BQ3.3: `@/…` is `src/…`, the alias every shadcn/ui project uses.
        const base = args.path.startsWith(SRC_ALIAS)
          ? '/src'
          : args.importer
            ? posix.dirname(args.importer)
            : '/';
        const relative = args.path.startsWith(SRC_ALIAS)
          ? args.path.slice(SRC_ALIAS.length)
          : args.path;
        const target = posix.normalize(posix.join(base, relative)).replace(/^\//, '');
        for (const extension of EXTENSIONS) {
          if (files.has(target + extension)) {
            return { path: `/${target}${extension}`, namespace: 'site' };
          }
        }
        return { errors: [{ text: `Can't find "${args.path}" (looked for ${target})` }] };
      });
      builder.onLoad({ filter: /.*/, namespace: 'icons' }, () => {
        const icons = iconModule(files);
        return icons.errors.length > 0
          ? { errors: icons.errors.map((text) => ({ text })) }
          : { contents: icons.contents, loader: 'js' };
      });
      builder.onLoad({ filter: /.*/, namespace: 'vendor' }, (args) => ({
        contents: `module.exports = globalThis.__ORNGPAGES_VENDOR__.modules[${JSON.stringify(args.path)}];`,
        loader: 'js',
      }));
      builder.onLoad({ filter: /.*/, namespace: 'site' }, (args) => {
        const path = args.path.slice(1);
        return {
          // BQ3.1: a Tailwind site's styles are compiled by Tailwind (`tailwind.ts`), not bundled.
          contents: tailwind && path === STYLES_PATH ? '' : (files.get(path) ?? ''),
          loader: path.endsWith('.css')
            ? 'css'
            : path.endsWith('.json')
              ? 'json'
              : path.endsWith('.ts')
                ? 'ts'
                : 'tsx',
          resolveDir: posix.dirname(args.path),
        };
      });
    },
  };
}

/**
 * EXTERNAL-BACKEND-PLAN EB3.2: the files a page reaches through its own imports, from esbuild's import graph. A static
 * page has no JavaScript in the browser, so the Supabase client would do nothing there: it must be an app page. The
 * Layout may use it (it is around app pages too, and shows its signed-out look on static ones).
 */
function staticPagesOnSupabase(metafile: Metafile, pageFiles: readonly string[]): CodeDiagnostic[] {
  const reaches = (start: string): boolean => {
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length > 0) {
      const path = queue.pop()!;
      if (path === `vendor:${SUPABASE_MODULE}`) return true;
      if (seen.has(path)) continue;
      seen.add(path);
      queue.push(...(metafile.inputs[path]?.imports.map((entry) => entry.path) ?? []));
    }
    return false;
  };
  return [...new Set(pageFiles)]
    .filter((file) => reaches(`site:/${file}`))
    .map((file) => ({
      file,
      line: null,
      column: null,
      message: `This page uses the Supabase client (${SUPABASE_CLIENT_PATH}), which only runs on app pages. Give its page "render": "app" in site.json`,
    }));
}

/** C3.1: bundles a site's virtual file tree into one IIFE (`globalThis.__ORNGPAGES_SITE__`) plus its CSS. */
export async function bundleSite(files: ReadonlyMap<string, string>): Promise<BundleResult> {
  const diagnostics: CodeDiagnostic[] = [];
  const empty = (manifest: SiteManifest | null = null, theme: Theme | null = null) => ({
    ok: false,
    diagnostics,
    manifest,
    theme,
    app: null,
    accessReport: null,
    js: '',
    css: '',
  });

  // EB3: the owner's Supabase side (functions, changes that ran) is kept beside the site, never built into it.
  const backend = backendModeOf(files);
  if (files.has(BACKEND_CONFIG_PATH) && backend === 'built-in') {
    parseJsonFile(
      files,
      BACKEND_CONFIG_PATH,
      (value) => BackendConfigSchema.safeParse(value),
      diagnostics,
    );
  }
  const counted = [...files.keys()].filter(
    (path) =>
      !isManagedPath(path) && !isServerSidePath(path) && !path.endsWith(`/${FOLDER_KEEP_FILE}`),
  );
  if (counted.length > MAX_SITE_FILES) {
    diagnostics.push({
      file: null,
      line: null,
      column: null,
      message: `A site can have at most ${MAX_SITE_FILES} files`,
    });
  }
  for (const [path, content] of files) {
    if (!isCodeFilePath(path)) {
      diagnostics.push({
        file: path,
        line: null,
        column: null,
        message: `Files must live under src/ as .tsx, .ts, .css or .json (names use letters, digits, -, _ and ., folders at most 6 deep); notes can be .md anywhere${
          // BQ1.6: `styles.css.chat-append`, `site.json-snippet`: an invented file meant to add to a real one.
          /\.(?:tsx?|css|json)[.\-_][\w.-]+$/.test(path)
            ? '. To add to an existing file, use edit_files with append: true and no oldText'
            : ''
        }`,
      });
    }
    if (content.length > MAX_FILE_BYTES) {
      diagnostics.push({ file: path, line: null, column: null, message: 'This file is too large' });
    }
    if (!isManagedPath(path) && !isServerSidePath(path) && /\.(?:tsx?|css|json)$/.test(path)) {
      diagnostics.push(...checkBanned(path, content, backend));
    }
    if (backend === 'supabase' && holdsSupabaseSecret(content)) {
      diagnostics.push({
        file: path,
        line: null,
        column: null,
        message:
          "This file holds a Supabase secret key, which gives everyone full access to the data. Take it out; functions read keys with Deno.env.get, and the owner should replace this one in Supabase's API settings",
      });
    }
  }
  const manifest = parseJsonFile(
    files,
    SITE_MANIFEST_PATH,
    (value) => SiteManifestSchema.safeParse(value),
    diagnostics,
  );
  const theme = parseJsonFile(
    files,
    THEME_PATH,
    (value) => ThemeSchema.safeParse(value),
    diagnostics,
  );
  const app = parseAppDefinition(files, manifest, diagnostics, backend);
  if (!manifest || !theme || diagnostics.length > 0) {
    return empty(manifest, theme);
  }
  for (const page of manifest.pages) {
    if (!files.has(page.file)) {
      diagnostics.push({
        file: SITE_MANIFEST_PATH,
        line: null,
        column: null,
        message: `Page ${page.path} points to ${page.file}, which doesn't exist`,
      });
    }
  }
  if (!files.has('src/Layout.tsx')) {
    diagnostics.push({
      file: 'src/Layout.tsx',
      line: null,
      column: null,
      message: 'src/Layout.tsx is missing',
    });
  }
  if (diagnostics.length > 0) {
    return empty(manifest, theme);
  }

  const recordPages = Object.values(app?.schema?.collections ?? {}).flatMap((collection) =>
    collection.pages ? [[collection.pages.path, collection.pages.file] as const] : [],
  );
  const tailwind = usesTailwind(files);
  const entry = [
    `import Layout from './src/Layout';`,
    ...(files.has(STYLES_PATH) && !tailwind ? [`import './${STYLES_PATH}';`] : []),
    ...manifest.pages.map((page, index) => `import P${index} from './${page.file}';`),
    ...recordPages.map(([, file], index) => `import R${index} from './${file}';`),
    `export { Layout };`,
    `export const pages = { ${manifest.pages.map((page, index) => `${JSON.stringify(page.path)}: P${index}`).join(', ')} };`,
    // DY1.1: one page per record (`/shop/:slug`), from `app/schema.json`; rendered per record from DY2.2.
    `export const recordPages = { ${recordPages.map(([path], index) => `${JSON.stringify(path)}: R${index}`).join(', ')} };`,
  ].join('\n');

  try {
    const result = await build({
      stdin: { contents: entry, loader: 'ts', resolveDir: '/', sourcefile: 'entry.ts' },
      bundle: true,
      write: false,
      metafile: backend === 'supabase',
      outdir: '/out',
      format: 'iife',
      globalName: '__ORNGPAGES_SITE__',
      platform: 'neutral',
      target: 'es2022',
      jsx: 'automatic',
      // Every element carries where it was written; the kit's runtime turns that into `data-orngpages-src` in the
      // preview only (EDIT-MODE-PLAN E1), so edit mode can map a tap back to its exact JSX.
      jsxDev: true,
      minify: false,
      logLevel: 'silent',
      // The managed scaffold, notes and folder markers aren't part of the site (docs/archive/CODE-VIEW-PLAN.md D1.5).
      plugins: [virtualFs(buildInputs(files), tailwind, backend)],
      loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty' },
    });
    if (result.metafile) {
      const misplaced = staticPagesOnSupabase(result.metafile, [
        ...manifest.pages.filter((page) => page.render !== 'app').map((page) => page.file),
        ...recordPages.map(([, file]) => file),
      ]);
      if (misplaced.length > 0) {
        diagnostics.push(...misplaced);
        return empty(manifest, theme);
      }
    }
    const js = result.outputFiles.find((file) => file.path.endsWith('.js'))?.text ?? '';
    const css = result.outputFiles.find((file) => file.path.endsWith('.css'))?.text ?? '';
    const accessReport = app?.schema
      ? accessReportText(runAccessTests(app.schema).report) || null
      : null;
    return {
      ok: true,
      diagnostics: result.warnings.map(fromEsbuild),
      manifest,
      theme,
      app,
      accessReport,
      js,
      css,
    };
  } catch (error) {
    const failure = error as { errors?: Message[] };
    diagnostics.push(
      ...(failure.errors?.map(fromEsbuild) ?? [
        { file: null, line: null, column: null, message: String(error) },
      ]),
    );
    return empty(manifest, theme);
  }
}
