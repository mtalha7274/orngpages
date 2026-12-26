import {
  FOLDER_KEEP_FILE,
  isCodeFilePath,
  isManagedPath,
  PRODUCT_NAME,
  SITE_MANIFEST_PATH,
  SiteManifestSchema,
  STYLES_PATH,
  THEME_PATH,
  ThemeSchema,
} from '@repo/shared';
import {
  APP_SCHEMA_PATH,
  AppSchemaSchema,
  appTypesDeclaration,
  SECRET_NAME_RE,
} from '@repo/shared/app';
import { backendOf } from '@repo/shared/backend';
import { themeToCss } from '@repo/site-components';
import { initialsSvg } from '../../seo/render/favicons';
import {
  PRELUDE,
  TAILWIND_IMPORT_RE,
  TAILWIND_TOKENS,
  usesTailwind,
  V3_DIRECTIVES_RE,
} from '../build/tailwind';
import { EXPORT_README_PATH } from '../code-tree-view';
import { README_PATH, scaffoldFiles } from '../scaffold';
import {
  EXPORT_IMAGE_LIMIT_BYTES,
  EXPORT_IMAGES_DIR,
  findImageRefs,
  imageFileName,
  rewriteUrls,
} from './images';
import { type KitExportFiles, loadKitExport } from './kit';
import {
  configSource,
  ENV_DTS,
  entryServerSource,
  envExample,
  exportReadme,
  GITIGNORE,
  headersFile,
  NETLIFY_TOML,
  NVMRC,
  prerenderScript,
  browserPages,
  staticPages,
} from './templates';

/**
 * CODE-EXPORT-PLAN CE2: one function feeds the Code view, the download and GitHub, so all three always match. It's
 * deterministic: the same files (and image bytes) give the same tree, so GitHub can skip no-op commits and the download
 * can be cached. CE2.8: it takes the owner's files from `project_files` and its own generators only, so secrets,
 * `.env*`, chats, history, leads and records can't be in it.
 */

/** Bumped whenever the generated files change shape: part of the download cache key (CE3.2). */
export const EXPORT_FORMAT_VERSION = 2;

/** The generated folder inside `src/` (read-only in the Code view; each export rewrites it). */
export const GENERATED_SRC_DIR = 'src/orngpages';
const TAILWIND_CSS_IMPORT = '@import "./orngpages/tailwind.css";';
const TAILWIND_CSS_IMPORT_RE = /@import\s+(["'])\.\/orngpages\/tailwind\.css\1[^;]*;?/;

export interface ExportTreeOptions {
  projectId: string;
  /** Where exported forms post (`<APP_URL>/api/v1/forms/<projectId>`, CE4.1). */
  formEndpoint: string;
  /** `ASSETS_PUBLIC_BASE_URL`: image URLs under it are this project's uploads (CE2.6). */
  assetsBaseUrl: string;
  /** Reads one storage key (only ever `assets/<projectId>/…`). Without it, images stay links. */
  readAsset?: (key: string) => Promise<Uint8Array | null>;
  /** CE0.6: 200 MB by default. */
  imageLimitBytes?: number;
  /** The kit's files; loaded (once per process) when left out. */
  kit?: KitExportFiles;
  /** CE6.2: the project's secret names, listed in `.env.example` and the README. Never values. */
  secretNames?: readonly string[];
  /**
   * GC11.4, GitHub only: images the repo already holds under a name someone else gave them (asset URL → path inside
   * `public/images/`). The code points at that name and the file isn't sent again, so an image that came in from a
   * commit doesn't come back out as a renaming commit.
   */
  repoImages?: ReadonlyMap<string, string>;
}

export interface ExportImageStats {
  /** Distinct image URLs of this project's own uploads in the code. */
  referenced: number;
  /** How many are in `public/images/`. */
  bundled: number;
  bytes: number;
  /** False when they were over the limit (or couldn't be read) and stay links. */
  withinLimit: boolean;
  /** Asset URLs that aren't this project's: never fetched, left as links. */
  foreign: number;
}

export interface ExportTreeResult {
  /** Path → content, sorted by path. Text is a string, images are bytes. */
  files: Map<string, string | Uint8Array>;
  /** CE2.5: pages that need the platform and are left out of the static build. */
  outsidePages: string[];
  images: ExportImageStats;
  /** GC11.4: which asset each image path in the tree stands for (`public/images/…` → its URL), the way back. */
  imageUrls: Map<string, string>;
  /** GC11.4: of those, the ones the repo already holds (`repoImages`), so they aren't in `files`. */
  keptImages: string[];
  /** The owner's README.md is at `docs/README.md` here (the root one is the export's own). */
  ownReadme: boolean;
  formatVersion: number;
}

/** CE2.2: the owner's `src/styles.css` with its Tailwind import pointing at the generated setup. */
export function swapTailwindImport(styles: string): string {
  const marked = styles.replace(TAILWIND_IMPORT_RE, '\0').replaceAll(V3_DIRECTIVES_RE, '\0');
  return marked.includes('\0')
    ? marked.replace('\0', TAILWIND_CSS_IMPORT).replaceAll('\0', '')
    : `${TAILWIND_CSS_IMPORT}\n${styles}`;
}

/** GC11.4: the way back: the generated setup's import becomes the project's own again (`current`: its styles now). */
export function restoreTailwindImport(styles: string, current: string | undefined): string {
  const own = current?.match(TAILWIND_IMPORT_RE)?.[0] ?? '@import "tailwindcss";';
  return styles.replace(TAILWIND_CSS_IMPORT_RE, () => own);
}

/** CE2.2: today's Tailwind prelude, scanning `src/**\/*.{ts,tsx}` only, like the live build. */
export const EXPORT_TAILWIND_CSS = `/* Generated by ${PRODUCT_NAME} on export: read-only. Tailwind as the live site uses it. */\n${PRELUDE.replace(
  "@import 'tailwindcss/utilities.css' layer(utilities);",
  '@import \'tailwindcss/utilities.css\' layer(utilities) source(none);\n@source "../**/*.{ts,tsx}";',
)}`;

function themeCss(theme: Parameters<typeof themeToCss>[0]): string {
  const tokens = Object.entries(TAILWIND_TOKENS)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');
  return `/* Generated by ${PRODUCT_NAME} on export from theme.json: read-only. */\n${themeToCss(theme)}\n:root {\n${tokens}\n}\n`;
}

function parseJson(raw: string | undefined): unknown {
  try {
    return raw === undefined ? undefined : (JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

function parse<T>(raw: string | undefined, schema: { parse: (value: unknown) => T }): T {
  return schema.parse(JSON.parse(raw ?? ''));
}

/** CE2.8: only paths the store's rules allow, without folder markers; managed and generated files are made fresh. */
function ownerFiles(files: ReadonlyMap<string, string>): Map<string, string> {
  return new Map(
    [...files].filter(
      ([path]) =>
        isCodeFilePath(path) &&
        !path.endsWith(FOLDER_KEEP_FILE) &&
        !isManagedPath(path) &&
        !path.startsWith(`${GENERATED_SRC_DIR}/`),
    ),
  );
}

function sortedTree(entries: Map<string, string | Uint8Array>): Map<string, string | Uint8Array> {
  return new Map([...entries].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** CE6.2: unique, sorted, env-safe secret names (connection secrets like Stripe's are lowercase and left out). */
export function cleanSecretNames(names: readonly string[]): string[] {
  return [...new Set(names.filter((name) => SECRET_NAME_RE.test(name)))].toSorted();
}

/** CE2: the whole exported project. */
export async function exportTree(
  input: ReadonlyMap<string, string>,
  options: ExportTreeOptions,
): Promise<ExportTreeResult> {
  const manifest = parse(input.get(SITE_MANIFEST_PATH), SiteManifestSchema);
  const theme = parse(input.get(THEME_PATH), ThemeSchema);
  const tailwind = usesTailwind(input);
  const owner = ownerFiles(input);

  // CE2.6: this project's photos into public/images/, the links rewritten; everything else stays a link.
  const refs = findImageRefs(owner, options.assetsBaseUrl, options.projectId);
  const own = refs.filter((ref) => ref.key !== null);
  const images = new Map<string, Uint8Array>();
  const replacements = new Map<string, string>();
  const imageUrls = new Map<string, string>();
  const keptImages: string[] = [];
  let bytes = 0;
  let withinLimit = own.length === 0 || options.readAsset !== undefined;
  if (options.readAsset && own.length > 0) {
    const limit = options.imageLimitBytes ?? EXPORT_IMAGE_LIMIT_BYTES;
    const names = new Set<string>(options.repoImages?.values());
    for (const ref of own) {
      const kept = options.repoImages?.get(ref.url);
      if (kept !== undefined) {
        keptImages.push(`${EXPORT_IMAGES_DIR}/${kept}`);
        imageUrls.set(`${EXPORT_IMAGES_DIR}/${kept}`, ref.url);
        replacements.set(ref.url, `/images/${kept}`);
        continue;
      }
      // One at a time, in order: the total is checked before the next read.
      // eslint-disable-next-line no-await-in-loop
      const data = await options.readAsset(ref.key!);
      if (!data) {
        continue;
      }
      bytes += data.byteLength;
      if (bytes > limit) {
        withinLimit = false;
        break;
      }
      let name = imageFileName(ref.key!);
      for (let suffix = 2; names.has(name); suffix += 1) {
        name = `${suffix}-${imageFileName(ref.key!)}`;
      }
      names.add(name);
      images.set(`${EXPORT_IMAGES_DIR}/${name}`, data);
      imageUrls.set(`${EXPORT_IMAGES_DIR}/${name}`, ref.url);
      replacements.set(ref.url, `/images/${name}`);
    }
  }
  if (!withinLimit) {
    images.clear();
    replacements.clear();
    imageUrls.clear();
    keptImages.length = 0;
    bytes = 0;
  }
  rewriteUrls(owner, replacements);

  // CE2.2: the only change to an owner file.
  const styles = owner.get(STYLES_PATH);
  if (tailwind && styles !== undefined) {
    owner.set(STYLES_PATH, swapTailwindImport(styles));
  }
  const ownReadme = owner.has(README_PATH);
  if (ownReadme) {
    owner.set(EXPORT_README_PATH, owner.get(README_PATH)!);
    owner.delete(README_PATH);
  }

  const schemaRaw = input.get(APP_SCHEMA_PATH);
  const schemaJson = parseJson(schemaRaw);
  const schema = schemaJson === undefined ? null : AppSchemaSchema.safeParse(schemaJson);
  // Listed from the raw file: a page the schema names is outside the build whatever else the schema says.
  const recordPages = Object.values(
    (schemaJson as { collections?: Record<string, { pages?: { path?: unknown } }> } | undefined)
      ?.collections ?? {},
  ).flatMap((collection) =>
    typeof collection?.pages?.path === 'string' ? [collection.pages.path] : [],
  );
  // EXTERNAL-BACKEND-PLAN EB3.6: an app on its owner's own Supabase runs anywhere, app pages included.
  const backend = backendOf(input);
  const staticPaths = new Set(
    [...staticPages(manifest), ...browserPages(manifest, backend !== null)].map(
      (page) => page.path,
    ),
  );
  const outsidePages = [
    ...manifest.pages.filter((page) => !staticPaths.has(page.path)).map((page) => page.path),
    ...recordPages,
  ];
  const hasApp = schemaRaw !== undefined;

  const secretNames = cleanSecretNames(options.secretNames ?? []);
  const kit = options.kit ?? (await loadKitExport());
  const tree = new Map<string, string | Uint8Array>(owner);
  const generated: Record<string, string> = {
    ...scaffoldFiles(input),
    ...kit.files,
    [`${GENERATED_SRC_DIR}/theme.css`]: themeCss(theme),
    [`${GENERATED_SRC_DIR}/config.ts`]: configSource(options.formEndpoint),
    [`${GENERATED_SRC_DIR}/env.d.ts`]: ENV_DTS,
    ...(tailwind ? { [`${GENERATED_SRC_DIR}/tailwind.css`]: EXPORT_TAILWIND_CSS } : {}),
    ...(schema?.success
      ? { [`${GENERATED_SRC_DIR}/app.d.ts`]: appTypesDeclaration(schema.data) }
      : {}),
    'src/entry-server.tsx': entryServerSource(manifest, theme, backend !== null),
    'scripts/prerender.mjs': prerenderScript(backend !== null),
    [README_PATH]: exportReadme({
      manifest,
      tailwind,
      outsidePages,
      imagesBundled: withinLimit,
      imageCount: own.length,
      hasApp,
      ownReadme,
      secretNames,
      supabaseRef: backend?.ref,
    }),
    '.gitignore': GITIGNORE,
    '.env.example': envExample(options.formEndpoint, secretNames),
    '.nvmrc': NVMRC,
    'netlify.toml': NETLIFY_TOML,
    'public/_headers': headersFile(options.formEndpoint, options.assetsBaseUrl, backend?.ref),
    'public/favicon.svg': `${initialsSvg(manifest.name, theme)}\n`,
  };
  for (const [path, content] of Object.entries(generated)) {
    tree.set(path, content);
  }
  for (const [path, data] of images) {
    tree.set(path, data);
  }

  return {
    files: sortedTree(tree),
    outsidePages,
    images: {
      referenced: own.length,
      bundled: images.size,
      bytes,
      withinLimit,
      foreign: refs.length - own.length,
    },
    imageUrls,
    keptImages,
    ownReadme,
    formatVersion: EXPORT_FORMAT_VERSION,
  };
}
