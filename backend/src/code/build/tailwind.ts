import { readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { type CodeDiagnostic, STYLES_PATH } from '@repo/shared';
import { Scanner } from '@tailwindcss/oxide';
import { transform } from 'esbuild';
import { compile } from 'tailwindcss';
import { originalClassNames, usesOriginalCss } from './original-css';

/**
 * BUILDER-QUALITY-PLAN BQ3.1–BQ3.2: Tailwind CSS v4 in the site build. A site uses it when `src/styles.css` imports it
 * (`@import "tailwindcss";`, as in any Tailwind v4 project); new projects start that way, and older sites keep their
 * plain CSS untouched. The classes in the site's files are compiled in memory on every build (no config, no
 * plugins), and the theme (`theme.json`) is exposed under shadcn/ui's token names (`bg-primary`,
 * `text-muted-foreground`, `rounded-lg`, `font-heading`). The kit's own CSS sits in the `components` layer, so
 * utilities always win over it.
 */

export const TAILWIND_IMPORT_RE = /@import\s+(["'])tailwindcss\1[^;]*;?/;
/** Tailwind v3's directives, written out of habit: the same as the v4 import. */
export const V3_DIRECTIVES_RE = /@tailwind\s+(?:base|components|utilities|variants)\s*;?/g;

/** Whether the site's styles use Tailwind. */
export function usesTailwind(files: ReadonlyMap<string, string>): boolean {
  const styles = files.get(STYLES_PATH);
  return (
    styles !== undefined &&
    (TAILWIND_IMPORT_RE.test(styles) || /@tailwind\s+utilities/.test(styles))
  );
}

/** The theme under shadcn/ui's names, plus the brand colours shadcn has no name for. Values follow `theme.json`. */
export const TAILWIND_TOKENS: Readonly<Record<string, string>> = {
  '--background': 'var(--c-bg)',
  '--foreground': 'var(--c-fg)',
  '--card': 'var(--c-surface)',
  '--card-foreground': 'var(--c-fg)',
  '--popover': 'var(--c-bg)',
  '--popover-foreground': 'var(--c-fg)',
  '--primary': 'var(--c-primary)',
  '--primary-foreground': 'var(--c-primary-fg)',
  '--secondary': 'var(--c-surface)',
  '--secondary-foreground': 'var(--c-fg)',
  '--muted': 'var(--c-surface)',
  '--muted-foreground': 'var(--c-muted)',
  '--accent': 'color-mix(in srgb, var(--c-primary) 10%, var(--c-bg))',
  '--accent-foreground': 'var(--c-fg)',
  '--destructive': '#dc2626',
  '--destructive-foreground': '#ffffff',
  '--border': 'var(--c-border)',
  '--input': 'var(--c-border)',
  '--ring': 'var(--c-primary)',
  '--surface': 'var(--c-surface)',
  '--brand-secondary': 'var(--c-secondary)',
  '--brand-accent': 'var(--c-accent)',
};

/** What the kit's own classes relied on that Tailwind's reset removes: bullets and underlined links in prose. */
export const KIT_COMPAT_CSS =
  '.prose ul{list-style:disc}.prose ol{list-style:decimal}.prose a{text-decoration:underline}';

/**
 * BUILDER-QUALITY-PLAN BQ11.8: a heading's long word breaks instead of running off a phone's screen. Big uppercase
 * headings (60 px on a phone) found "NEIGHBOURHOOD" 500 px wide on a 390 px screen. Only a word that can't fit
 * breaks, so nothing changes on headings that fit; a utility (`break-normal`) still overrides it.
 */
export const TEXT_FIT_CSS = 'h1,h2,h3,h4{overflow-wrap:break-word}';

/**
 * BUILDER-QUALITY-PLAN BQ8.2: `reveal` fades a block up as it scrolls into view, in CSS alone (a scroll-driven
 * animation), so it works on static pages with no script. Only where the browser has scroll timelines and the visitor
 * hasn't asked for less motion; anywhere else the block is simply there. A block already in view when the page opens
 * is past its entry, so nothing above the fold ever starts hidden.
 */
export const MOTION_CSS =
  // `transform`, not `translate`: Tailwind's `translate-y-*` and `hover:-translate-y-*` use `translate`, and the two
  // compose. `backwards`: once the block is in, the animation lets go of it, so its hover and offsets apply as written.
  '@keyframes reveal-up{from{opacity:0;transform:translateY(1.25rem)}to{opacity:1;transform:none}}' +
  '@supports (animation-timeline:view()){@media (prefers-reduced-motion:no-preference){' +
  '.reveal{animation:reveal-up linear backwards;animation-timeline:view();animation-range:entry 0% entry 35%}}}';

/** Up to this many tabs in one Tabs (the positions the CSS below knows). */
const MAX_TABS = 8;

/**
 * BQ3.3 / BQ8.1: what the interactive UI components (`code/ui-components-interactive.ts`) need from CSS. A popover that
 * isn't open is hidden even when its classes set a display; open ones fade in, a sheet slides in from its side, and a
 * dropdown or popover sits under its trigger where the browser can anchor it (centred elsewhere). Tabs show the panel
 * in the position of the checked trigger (the first when none is).
 */
export const INTERACTIVE_CSS =
  // A panel's margin places it, so nothing else may set one: Tailwind's preflight zeroes every margin (which undid the
  // browser's centring), and a parent's `space-y-*` reaches a panel that sits among its children.
  '[popover]:not(:popover-open){display:none!important}[popover]{margin:auto!important}' +
  '[data-slot=sheet-content]{margin:0!important}' +
  '[popover]{opacity:0;transition:opacity .15s ease,translate .2s ease}[popover]:popover-open{opacity:1}' +
  '@starting-style{[popover]:popover-open{opacity:0}' +
  '[data-slot=dialog-content]:popover-open{translate:0 .5rem}' +
  '[data-slot=sheet-content][data-side=right]:popover-open{translate:100% 0}' +
  '[data-slot=sheet-content][data-side=left]:popover-open{translate:-100% 0}' +
  '[data-slot=sheet-content][data-side=top]:popover-open{translate:0 -100%}' +
  '[data-slot=sheet-content][data-side=bottom]:popover-open{translate:0 100%}}' +
  '@supports (position-area:bottom){[data-slot=popover-content],[data-slot=dropdown-menu-content]{inset:auto;margin:.375rem 0 0!important;position-area:bottom;position-try-fallbacks:flip-block}' +
  '[data-slot=popover-content][data-align=start],[data-slot=dropdown-menu-content][data-align=start]{position-area:bottom span-right}' +
  '[data-slot=popover-content][data-align=end],[data-slot=dropdown-menu-content][data-align=end]{position-area:bottom span-left}}' +
  Array.from(
    { length: MAX_TABS },
    (_, at) =>
      `[data-tabs]:has(>[data-tab-list]>:nth-child(${at + 1}) input:checked)>[data-tab-panel]:not(:nth-child(${at + 2}))`,
  ).join(',') +
  `,[data-tabs]:not(:has(>[data-tab-list] input:checked))>[data-tab-panel]:not(:nth-child(2)){display:none!important}`;

const TOKENS_CSS = `:root{${Object.entries(TAILWIND_TOKENS)
  .map(([name, value]) => `${name}:${value}`)
  .join(';')}}`;

/** What `@import "tailwindcss"` stands for here: Tailwind's layers, its default theme inlined (so `text-4xl` is
 * Tailwind's size, not a site variable's), the theme's tokens, class-based dark mode (never the visitor's OS setting:
 * a site has one look), and a centred container with side padding (the kit's width). Exported projects ship it as
 * `src/orngpages/tailwind.css` (CODE-EXPORT-PLAN CE2.2). */
const PREFLIGHT_LINE = "@import 'tailwindcss/preflight.css' layer(base);\n";

export const PRELUDE = `@layer theme, base, components, utilities;
@import 'tailwindcss/theme.css' layer(theme) theme(inline);
@import 'tailwindcss/preflight.css' layer(base);
@import 'tailwindcss/utilities.css' layer(utilities);
@custom-variant dark (&:where(.dark, .dark *));
@theme inline {
${Object.keys(TAILWIND_TOKENS)
  .map((name) => `  --color-${name.slice(2)}: var(${name});`)
  .join('\n')}
  --font-heading: var(--font-heading);
  --font-body: var(--font-body);
  --font-sans: var(--font-body);
  --font-accent: var(--font-accent);
  --radius-sm: calc(var(--radius-card) * 0.5);
  --radius-md: calc(var(--radius-card) * 0.75);
  --radius-lg: var(--radius-card);
  --radius-xl: calc(var(--radius-card) * 1.25);
  --radius-2xl: calc(var(--radius-card) * 1.5);
  --radius-card: var(--radius-card);
  --radius-control: var(--radius);
  --radius-button: var(--btn-radius);
}
@utility container {
  width: min(100%, 76rem);
  margin-inline: auto;
  padding-inline: clamp(1.25rem, 4vw, 2rem);
}
`;

const PACKAGE_DIR = dirname(require.resolve('tailwindcss/package.json'));
const PACKAGE_FILES = new Set(['theme.css', 'preflight.css', 'utilities.css']);
const packageCss = new Map<string, string>();

function readPackageCss(file: string): string {
  let content = packageCss.get(file);
  if (content === undefined) {
    content = readFileSync(join(PACKAGE_DIR, file), 'utf8');
    packageCss.set(file, content);
  }
  return content;
}

/** Browsers the CSS is lowered for (nesting flattened); Tailwind v4's own floor. */
const CSS_TARGETS = ['chrome111', 'safari16', 'firefox128'];

export interface TailwindResult {
  css: string;
  diagnostics: CodeDiagnostic[];
}

/** The site's compiled Tailwind CSS: its own `src/styles.css` (with `@apply`, `@theme`, `@utility` and plain CSS),
 * then the classes its files use. Theme variables, tokens and the kit's CSS are added by the caller. */
export async function tailwindCss(files: ReadonlyMap<string, string>): Promise<TailwindResult> {
  const source = files.get(STYLES_PATH) ?? '';
  // Tailwind passes a remote `@import` through untouched; the browser would then load it (BQ1.4: fonts are theme's).
  const remote = [...source.matchAll(/@import\s+(?:url\()?\s*["']?((?:https?:)?\/\/[^"')\s;]+)/g)];
  if (remote.length > 0) {
    return {
      css: '',
      diagnostics: remote.map((match) => ({
        file: STYLES_PATH,
        line: source.slice(0, match.index).split('\n').length,
        column: null,
        message: `"${match[1]}" can't be imported. ${/fonts\.(?:googleapis|gstatic)/.test(match[1]!) ? 'Fonts come from theme.json: pick the heading and body font with update_theme (about 40 Google Fonts are available).' : "Other CSS must be the site's own files."}`,
      })),
    };
  }
  // CLONE-IMPORT-PLAN CN6.3: a site keeping its own CSS gets no reset, and none of its own classes as utilities.
  const original = usesOriginalCss(files) ? originalClassNames(files) : null;
  const prelude = original ? PRELUDE.replace(PREFLIGHT_LINE, '') : PRELUDE;
  const styles = source.replace(TAILWIND_IMPORT_RE, '\0').replaceAll(V3_DIRECTIVES_RE, '\0');
  const input = styles.includes('\0')
    ? styles.replace('\0', prelude).replaceAll('\0', '')
    : `${prelude}${styles}`;
  try {
    const compiler = await compile(input, {
      base: 'src',
      loadStylesheet: (id, base) => {
        const file = id.replace(/^tailwindcss\//, '');
        if (id.startsWith('tailwindcss/') && PACKAGE_FILES.has(file)) {
          return Promise.resolve({ path: file, base: PACKAGE_DIR, content: readPackageCss(file) });
        }
        const local = posix.normalize(posix.join(base.startsWith('src') ? base : 'src', id));
        const content = /^\.{1,2}\//.test(id) ? files.get(local) : undefined;
        if (content === undefined) {
          return Promise.reject(
            new Error(
              `"${id}" can't be imported. Fonts come from theme.json (update_theme); other CSS must be the site's own files.`,
            ),
          );
        }
        return Promise.resolve({ path: local, base: posix.dirname(local), content });
      },
      loadModule: (id) =>
        Promise.reject(
          new Error(`"${id}": Tailwind plugins and config files aren't available here.`),
        ),
    });
    const sources = [...files]
      .filter(([path]) => /^src\/.+\.(?:tsx|ts)$/.test(path))
      .map(([path, content]) => ({ content, extension: path.endsWith('.tsx') ? 'tsx' : 'ts' }));
    const scanned = new Scanner({}).scanFiles(sources);
    const candidates = original ? scanned.filter((name) => !original.has(name)) : scanned;
    const lowered = await transform(compiler.build(candidates), {
      loader: 'css',
      minify: true,
      target: CSS_TARGETS,
      logLevel: 'silent',
    });
    // CLONE-IMPORT-PLAN CN6.3: a clone's own CSS often sets the same names (Lovable and shadcn sites: `--foreground:
    // 220 40% 12%`, used as `hsl(var(--foreground))`); unlayered, ours replaced them and that text lost its colour
    // (gonzocar.com, 2026-11-18). In the lowest layer, the site's values win and ours fill only what it doesn't set.
    const tokens = original ? `@layer theme{${TOKENS_CSS}}` : TOKENS_CSS;
    return { css: `${lowered.code}${tokens}`, diagnostics: [] };
  } catch (error) {
    const failure = error as { errors?: { text: string }[] };
    const messages = failure.errors?.map((item) => item.text) ?? [
      error instanceof Error ? error.message : String(error),
    ];
    return {
      css: '',
      diagnostics: messages.map((message) => ({
        file: STYLES_PATH,
        line: null,
        column: null,
        message,
      })),
    };
  }
}
