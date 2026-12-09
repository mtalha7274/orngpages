import { posix } from 'node:path';
import { themeToCss } from '@repo/site-components';
import { SITE_CSS } from '@repo/site-components/server';
import { LAYOUT_PATH, SITE_MANIFEST_PATH } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { TAILWIND_TOKENS, usesTailwind } from './build/tailwind';
import { fixEmDashes } from './copy-lint';
import { fixAppWrites, fixSelectValues } from './app-values';
import { fixJsonFiles } from './json-fixes';

/**
 * AI-COST-PLAN Q3.4 (v0's "autofixers"): mistakes models make over and over are fixed before the build check,
 * without a model call, instead of failing the edit and costing a retry step. Only unambiguous fixes; anything
 * else still fails the build with its diagnostics.
 */

const DECLARE_RE = /(--[\w-]+)\s*:/g;
const USE_RE = /var\(\s*(--[\w-]+)/g;

/** Variables the kit and every theme define (the theme's values differ, its names don't). */
const BUILT_IN_VARS = new Set(
  [...`${SITE_CSS}${themeToCss(THEME_PRESETS[0]!.theme)}`.matchAll(DECLARE_RE)].map(
    (match) => match[1]!,
  ),
);

/** What models call the theme's colours and fonts, by the names other design systems use. */
const ALIASES: Record<string, string> = {
  background: '--c-bg',
  bg: '--c-bg',
  'bg-color': '--c-bg',
  foreground: '--c-fg',
  fg: '--c-fg',
  text: '--c-fg',
  'text-color': '--c-fg',
  primary: '--c-primary',
  brand: '--c-primary',
  'primary-foreground': '--c-primary-fg',
  'primary-fg': '--c-primary-fg',
  'on-primary': '--c-primary-fg',
  'primary-text': '--c-primary-fg',
  secondary: '--c-secondary',
  accent: '--c-accent',
  surface: '--c-surface',
  card: '--c-surface',
  panel: '--c-surface',
  muted: '--c-muted',
  'muted-foreground': '--c-muted',
  'text-muted': '--c-muted',
  'muted-text': '--c-muted',
  border: '--c-border',
  'border-color': '--c-border',
  'font-heading': '--font-heading',
  'heading-font': '--font-heading',
  'font-display': '--font-heading',
  display: '--font-heading',
  'font-body': '--font-body',
  'body-font': '--font-body',
  'font-sans': '--font-body',
};

const PREFIX_RE = /^--(?:c-|color-|colour-|theme-|clr-)?/;

/** The theme variable an unknown name almost certainly meant, or null. */
export function knownVariableFor(name: string): string | null {
  const key = name.replace(PREFIX_RE, '').toLowerCase();
  const target = ALIASES[key];
  return target && BUILT_IN_VARS.has(target) ? target : null;
}

/** `var(--c-background)` → `var(--c-bg)`, for names nobody declares. */
function fixCssVariables(source: string, declared: ReadonlySet<string>): string {
  return source.replaceAll(USE_RE, (whole, name: string) => {
    if (declared.has(name) || BUILT_IN_VARS.has(name)) {
      return whole;
    }
    const known = knownVariableFor(name);
    return known ? whole.replace(name, known) : whole;
  });
}

const KIT_COMPONENTS = [
  'LeadForm',
  'ContactButtons',
  'Icon',
  'SocialIcon',
  'Link',
  // BUILDER-ENHANCEMENTS EN8: the embeds.
  'MapEmbed',
  'VideoEmbed',
  'BookingEmbed',
  'InstagramEmbed',
  'ReviewsLink',
] as const;
const KIT_IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"]@orngpages\/site-kit['"];?[ \t]*$/m;

/** Kit components used in JSX but never imported (and not defined or imported under that name otherwise). */
function fixKitImports(source: string): string {
  const missing = KIT_COMPONENTS.filter((name) => {
    if (!new RegExp(`<${name}[\\s/>]`).test(source)) {
      return false;
    }
    const bound = new RegExp(
      `(?:import[^;]*\\b${name}\\b[^;]*from|(?:function|const|let|class)\\s+${name}\\b)`,
    );
    return !bound.test(source);
  });
  if (missing.length === 0) {
    return source;
  }
  const existing = KIT_IMPORT_RE.exec(source);
  if (existing) {
    const names = [
      ...existing[1]!
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
      ...missing,
    ];
    return source.replace(
      KIT_IMPORT_RE,
      `import { ${names.join(', ')} } from '@orngpages/site-kit';`,
    );
  }
  return `import { ${missing.join(', ')} } from '@orngpages/site-kit';\n${source}`;
}

const REACT_HOOKS = [
  'useState',
  'useEffect',
  'useMemo',
  'useRef',
  'useCallback',
  'useReducer',
  'useId',
  'useLayoutEffect',
  'useTransition',
  'useDeferredValue',
  'useContext',
] as const;
const REACT_NAMED_IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"]react['"];?[ \t]*$/m;

/** 2026-11-11 eval: React hooks called but never imported (`useState(` with no import), which fails the build with
 * "Cannot find name 'useState'". Added to the file's `react` import, or as one. Never when the name is bound
 * otherwise (its own function, an import from elsewhere) or only used as `React.useState`. */
export function fixReactImports(source: string): string {
  const missing = REACT_HOOKS.filter((name) => {
    if (!new RegExp(`(?<![\\w.$])${name}\\s*[<(]`).test(source)) {
      return false;
    }
    const bound = new RegExp(
      `(?:import[^;]*\\b${name}\\b[^;]*from|(?:function|const|let|var|class)\\s+${name}\\b)`,
    );
    return !bound.test(source);
  });
  if (missing.length === 0) {
    return source;
  }
  const existing = REACT_NAMED_IMPORT_RE.exec(source);
  if (existing) {
    const names = [
      ...existing[1]!
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
      ...missing,
    ];
    return source.replace(REACT_NAMED_IMPORT_RE, `import { ${names.join(', ')} } from 'react';`);
  }
  return `import { ${missing.join(', ')} } from 'react';\n${source}`;
}

/** The Layout's header and footer, written inline, get a `data-section-id` so the owner can point at and edit
 * them in the preview like any section. Only the first of each, and only when it has none. */
export function tagLayoutParts(source: string): string {
  let next = source;
  for (const tag of ['header', 'footer']) {
    if (next.includes(`data-section-id="${tag}"`)) {
      continue;
    }
    next = next.replace(
      new RegExp(`<${tag}\\b(?![^>]*data-section-id)`),
      `<${tag} data-section-id="${tag}"`,
    );
  }
  return next;
}

/** CHAT-PANEL-PLAN CP2.3: a page's own `<section>` elements get a `data-section-id` (`home`, `home-2`…), so the owner
 * can point at them and the structure check sees the page has sections. Sections that already have one are kept. */
export function tagPageSections(source: string, path: string): string {
  const base = (/([^/]+)\.tsx$/.exec(path)?.[1] ?? 'page').toLowerCase();
  const existing = new Set([...source.matchAll(/data-section-id="([^"]+)"/g)].map((m) => m[1]!));
  let index = 0;
  return source.replaceAll(/<section\b(?![^>]*data-section-id)/g, () => {
    let id: string;
    do {
      index += 1;
      id = index === 1 ? base : `${base}-${index}`;
    } while (existing.has(id));
    existing.add(id);
    return `<section data-section-id="${id}"`;
  });
}

const IMPORT_BINDINGS_RE = /^import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"][^'"]+['"]/gm;

/** The local names a file's imports bind (`import About from`, `import { Cart, Link as KitLink } from`). */
function importedNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(IMPORT_BINDINGS_RE)) {
    const clause = match[1]!;
    const defaultName = /^([A-Za-z_$][\w$]*)/.exec(clause)?.[1];
    if (defaultName) {
      names.add(defaultName);
    }
    for (const part of /\{([^}]*)\}/.exec(clause)?.[1]?.split(',') ?? []) {
      const local = part
        .trim()
        .split(/\s+as\s+/)
        .at(-1)
        ?.replace(/^type\s+/, '');
      if (local) {
        names.add(local);
      }
    }
  }
  return names;
}

/** BUILDER-QUALITY-PLAN BQ1.5: a component named like something it imports (a page `function About()` that imports
 * the `About` section, or `function Cart()` importing the kit's `Cart`) is renamed `AboutPage`; the JSX inside keeps
 * meaning the import. */
export function fixNameClashes(source: string, path: string): string {
  const imported = importedNames(source);
  const suffix = path.startsWith('src/pages/') ? 'Page' : 'View';
  let next = source;
  for (const match of source.matchAll(/(?:function|const|let|class)\s+([A-Z][\w$]*)\b/g)) {
    const name = match[1]!;
    const renamed = `${name}${suffix}`;
    if (!imported.has(name) || new RegExp(`\\b${renamed}\\b`).test(next)) {
      continue;
    }
    next = next
      .replace(new RegExp(`\\b(function|const|let|class)\\s+${name}\\b`), `$1 ${renamed}`)
      .replace(new RegExp(`export\\s+default\\s+${name}\\s*;`), `export default ${renamed};`);
  }
  return next;
}

/** BUILDER-QUALITY-PLAN BQ3.3: shadcn/ui's `@/` alias (`@/components/ui/button`, `@/lib/utils`) becomes the relative
 * path, so every import in the store is relative (renames, edit mode and the usage index follow those). */
export function fixSrcAlias(source: string, path: string): string {
  return source.replaceAll(
    /(\bfrom\s*|\bimport\s*)(['"])@\/([^'"]+)\2/g,
    (_, lead: string, quote: string, rest: string) => {
      const relative = posix.relative(posix.dirname(path), `src/${rest}`);
      return `${lead}${quote}${relative.startsWith('.') ? relative : `./${relative}`}${quote}`;
    },
  );
}

/** BQ3.3: shadcn/ui code imports these helpers from their packages; the kit exports the same names. */
const KIT_HELPER_PACKAGES =
  /(\bfrom\s*)(['"])(?:class-variance-authority|@radix-ui\/react-slot)\2/g;

export function fixHelperImports(source: string): string {
  return source.replaceAll(KIT_HELPER_PACKAGES, '$1$2@orngpages/site-kit$2');
}

/** The site file a relative import points at, or null. */
function importTarget(
  files: ReadonlyMap<string, string>,
  from: string,
  specifier: string,
): string | null {
  const base = posix.join(posix.dirname(from), specifier);
  return (
    [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find((candidate) =>
      files.has(candidate),
    ) ?? null
  );
}

function hasNamedExport(source: string, name: string): boolean {
  return (
    new RegExp(`export\\s+(?:const|function|class|let)\\s+${name}\\b`).test(source) ||
    new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`).test(source)
  );
}

/**
 * BQ9 (2026-10-18 benchmark): an import in the other style from the file's export. `import Textarea from
 * './ui/textarea'` when the file has only `export { Textarea }` (shadcn's components are named), and `import { Hero }
 * from './sections/Hero'` when Hero is its file's default export (sections and pages are).
 */
export function fixImportStyle(
  source: string,
  path: string,
  files: ReadonlyMap<string, string>,
): string {
  return source.replaceAll(
    /import\s+(?:(\w+)|\{\s*(\w+)\s*\})\s+from\s+(['"])(\.{1,2}\/[^'"]+)\3;?/g,
    (
      whole,
      defaultName: string | undefined,
      namedName: string | undefined,
      quote: string,
      specifier: string,
    ) => {
      const target = importTarget(files, path, specifier);
      const exported = target ? files.get(target)! : null;
      if (!exported) {
        return whole;
      }
      const hasDefault = /export\s+default\b/.test(exported);
      if (defaultName && !hasDefault && hasNamedExport(exported, defaultName)) {
        return `import { ${defaultName} } from ${quote}${specifier}${quote};`;
      }
      if (namedName && hasDefault && !hasNamedExport(exported, namedName)) {
        return `import ${namedName} from ${quote}${specifier}${quote};`;
      }
      return whole;
    },
  );
}

/**
 * BQ9 (both 2026-10-18 benchmark runs): a JSX expression closed without its brace, `{items.map((item) => (…))` then
 * `</ul>`, which esbuild reports as an unterminated regular expression. A line of only `)`s right before a closing
 * tag gets the `}`, as many times as the file is short of closing braces.
 */
export function fixUnclosedJsxExpressions(source: string): string {
  let missing = (source.match(/\{/g) ?? []).length - (source.match(/\}/g) ?? []).length;
  if (missing <= 0) {
    return source;
  }
  return source.replaceAll(/^([ \t]*\)+)[ \t]*\n(?=[ \t]*<\/)/gm, (whole, parens: string) => {
    if (missing <= 0) {
      return whole;
    }
    missing -= 1;
    return `${parens}}\n`;
  });
}

/**
 * BQ9 (third run, 2026-10-18): a component that stops after its `return (…);` without the function's closing `}`
 * (three files in one write). Only when the file's last line closes the return and the file is one brace short.
 */
export function fixMissingFinalBrace(source: string): string {
  const missing = (source.match(/\{/g) ?? []).length - (source.match(/\}/g) ?? []).length;
  if (missing !== 1 || !/\n[ \t]+\);?[ \t]*\n*$/.test(source)) {
    return source;
  }
  return `${source.trimEnd()}\n}\n`;
}

/** A line whose value is one single-quoted string with a word's apostrophe inside it. */
const APOSTROPHE_STRING_RE =
  /(^[ \t]*|[:=([,][ \t]*)'([^\n`]*?\w'\w[^\n`]*?)'([ \t]*[,;)\]}]*[ \t]*)$/gm;

/**
 * BQ9 (third run): an apostrophe inside a single-quoted string, `title: 'Cooked from Rosa's book',`. The string gets
 * double quotes, or its apostrophes escaped when the text has a double quote.
 */
export function fixApostropheStrings(source: string): string {
  return source.replaceAll(
    APOSTROPHE_STRING_RE,
    (_, before: string, text: string, after: string) =>
      text.includes('"')
        ? `${before}'${text.replaceAll(/(?<=\w)'(?=\w)/g, "\\'")}'${after}`
        : `${before}"${text}"${after}`,
  );
}

/** BUILDER-ENHANCEMENTS EN5: a whole file sent inside a Markdown fence (```tsx … ```). Never valid code, and a script
 * file still parses that way (as template literals), so the syntax check can't catch it. */
export function fixCodeFence(source: string): string {
  const match = /^\s*```[\w-]*[ \t]*\n([\s\S]*?)\n?```\s*$/.exec(source);
  return match ? `${match[1]!.trimEnd()}\n` : source;
}

/** HTML attributes models write in JSX out of habit. */
function fixJsxAttributes(source: string): string {
  return source.replaceAll(/(<[A-Za-z][\w.]*\b[^<>]*?\s)class=(["{])/g, '$1className=$2');
}

/** FOLLOW-THROUGH-PLAN T4.3: the kit's `Link` takes `to`; `href` out of habit fails the build. Safe for full URLs
 * too: `Link` renders `<a href={to}>`. */
function fixKitLinks(source: string): string {
  return source.replaceAll(/<Link\b(?![^<>]*\sto=)([^<>]*?)\shref=/g, '<Link$1 to=');
}

/** T4.3: a `<LeadForm>` without its required `formKey` gets the key the site already uses. */
function fixLeadFormKey(source: string, formKey: string): string {
  return source.replaceAll(/<LeadForm\b(?![^<>]*\bformKey=)/g, `<LeadForm formKey="${formKey}"`);
}

/** The form key the site's existing `<LeadForm>` uses, or `contact`. */
function siteFormKey(files: ReadonlyMap<string, string>): string {
  for (const content of files.values()) {
    const key = /<LeadForm\b[^<>]*\bformKey="([\w-]+)"/.exec(content)?.[1];
    if (key) {
      return key;
    }
  }
  return 'contact';
}

/** The kit's hooks that only work on an app page (they read the visitor's session and data in the browser). */
const APP_HOOK_RE =
  /\buse(?:Records|LiveQuery|Mutation|Action|Upload|Auth|RouteParams|AI)\s*(?:<[^>]*>)?\(/;

const LOCAL_IMPORT_RE = /\bfrom\s+['"]((?:\.{1,2}|@)\/[^'"]+)['"]/g;
const IMPORT_EXTENSIONS = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];

/**
 * AI-KEYS-PLAN AK3.7: whether a page or anything it imports from the site (its sections and components, followed to
 * any depth) uses the app hooks. A `useAI` section on the home page makes the home page an app page.
 */
export function pageUsesAppHooks(pageFile: string, files: ReadonlyMap<string, string>): boolean {
  const seen = new Set<string>();
  const queue = [pageFile];
  while (queue.length > 0 && seen.size < 200) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const source = files.get(path);
    if (!source) continue;
    if (APP_HOOK_RE.test(source)) return true;
    for (const match of source.matchAll(LOCAL_IMPORT_RE)) {
      const specifier = match[1]!;
      const base = specifier.startsWith('@/')
        ? `src/${specifier.slice(2)}`
        : posix.join(posix.dirname(path), specifier);
      const found = IMPORT_EXTENSIONS.map((ext) => `${base}${ext}`).find((candidate) =>
        files.has(candidate),
      );
      if (found && !seen.has(found)) queue.push(found);
    }
  }
  return false;
}

/**
 * BUILD-REVIEW J6: a page that uses the app hooks but isn't `render: "app"` in site.json is a dead page (its hooks and
 * handlers never run, its list shows a skeleton forever), and the build used to save it silently. Turned on in
 * site.json, with a note the model hears. Only when site.json or the page changed in this edit.
 */
export function fixAppPageRender(
  files: Map<string, string>,
  changed: readonly string[],
  isLocked: (path: string) => boolean,
  notes: string[],
): string[] {
  const manifest = files.get(SITE_MANIFEST_PATH);
  if (!manifest || isLocked(SITE_MANIFEST_PATH)) {
    return [];
  }
  let parsed: { pages?: { path?: string; file?: string; render?: string }[] };
  try {
    parsed = JSON.parse(manifest) as typeof parsed;
  } catch {
    return [];
  }
  const touched = new Set(changed);
  const turned: string[] = [];
  // A changed section or component can bring hooks to every page that imports it.
  const sourceChanged = changed.some((path) => /^src\/.*\.[jt]sx?$/.test(path));
  for (const page of parsed.pages ?? []) {
    if (
      page.render === 'app' ||
      !page.file ||
      !(sourceChanged || touched.has(page.file) || touched.has(SITE_MANIFEST_PATH))
    ) {
      continue;
    }
    if (pageUsesAppHooks(page.file, files)) {
      page.render = 'app';
      turned.push(page.path ?? page.file);
    }
  }
  if (turned.length === 0) {
    return [];
  }
  files.set(SITE_MANIFEST_PATH, `${JSON.stringify(parsed, null, 2)}\n`);
  notes.push(
    `site.json: ${turned.join(', ')} now ${turned.length === 1 ? 'has' : 'have'} render: "app" (${turned.length === 1 ? 'it uses' : 'they use'} app hooks like useRecords, which run only on app pages).`,
  );
  return [SITE_MANIFEST_PATH];
}

/**
 * Fixes the changed files in place and returns the paths it touched. `files` is the whole tree after the edit
 * (so a variable declared in another file isn't "unknown").
 */
export function autofix(
  files: Map<string, string>,
  changed: Iterable<string>,
  /** CODE-EXPORT-PLAN CE1.13.4: files the owner locked from the AI are never changed. */
  isLocked: (path: string) => boolean = () => false,
  /** BUILD-REVIEW J1/J2: what the JSON fixes changed that the model should hear (one line each). */
  notes: string[] = [],
): string[] {
  const paths = [...changed].filter((path) => !isLocked(path));
  // BUILDER-QUALITY-PLAN BQ1.1–BQ1.2: lenient JSON and the app schema's safe mistakes.
  const fixed = fixJsonFiles(files, paths, isLocked, notes);
  fixed.push(...fixAppPageRender(files, paths, isLocked, notes));
  // BUILD-REVIEW: a select value in another case than its option ('normal' for "Normal").
  for (const path of fixSelectValues(files, paths, notes)) {
    if (!fixed.includes(path)) fixed.push(path);
  }
  // WRITE CHECK: a collection the pages use that the schema lacks, and saves whose values are mechanically wrong.
  for (const path of fixAppWrites(files, paths, isLocked, notes)) {
    if (!fixed.includes(path)) fixed.push(path);
  }
  // BQ3.2: a Tailwind site has shadcn's token names (`--muted` is a background there, not the kit's muted text).
  const declared = new Set<string>(usesTailwind(files) ? Object.keys(TAILWIND_TOKENS) : []);
  for (const content of files.values()) {
    for (const match of content.matchAll(DECLARE_RE)) {
      declared.add(match[1]!);
    }
  }
  let formKey: string | undefined;
  for (const path of paths) {
    const before = files.get(path);
    if (before === undefined || !/\.(?:tsx?|css)$/.test(path)) {
      continue;
    }
    let after = fixCssVariables(fixCodeFence(before), declared);
    if (path.endsWith('.ts')) {
      after = fixHelperImports(fixSrcAlias(fixApostropheStrings(after), path));
    }
    if (path.endsWith('.tsx')) {
      const balanced = fixMissingFinalBrace(fixApostropheStrings(after));
      after = fixEmDashes(
        fixNameClashes(
          fixJsxAttributes(
            fixReactImports(
              fixKitImports(
                fixSrcAlias(fixHelperImports(fixUnclosedJsxExpressions(balanced)), path),
              ),
            ),
          ),
          path,
        ),
        path,
      );
      after = fixImportStyle(after, path, files);
      // Only the kit's own components: a site may define its own `Link`.
      const kitNames = new Set(
        (KIT_IMPORT_RE.exec(after)?.[1] ?? '').split(',').map((name) => name.trim()),
      );
      if (kitNames.has('Link')) {
        after = fixKitLinks(after);
      }
      if (kitNames.has('LeadForm')) {
        after = fixLeadFormKey(after, (formKey ??= siteFormKey(files)));
      }
    }
    if (path === LAYOUT_PATH) {
      after = tagLayoutParts(after);
    } else if (/^src\/pages\/[^/]+\.tsx$/.test(path)) {
      after = tagPageSections(after, path);
    }
    if (after !== before) {
      files.set(path, after);
      fixed.push(path);
    }
  }
  return fixed;
}
