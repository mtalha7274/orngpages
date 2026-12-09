import { STYLES_PATH } from '@repo/shared';

/**
 * CLONE-IMPORT-PLAN CN6.3: a site that keeps another site's own CSS (a pixel-perfect clone). `src/styles.css` imports
 * the files into the `original` layer (`@import "./original/site-1.css" layer(original);`), after declaring the layer
 * order `theme, base, components, original, utilities`. The build then:
 *
 * - leaves out Tailwind's reset (preflight), which would undo the site's own element styles;
 * - never makes a Tailwind utility out of a class the site's CSS defines (`container`, `collapse`, `mt-5`), so
 *   Bootstrap's `.container` stays Bootstrap's, while new utilities (`self-center`) still work and win over it;
 * - keeps from the kit's CSS only what can't touch the copied markup: no element-wide rules (`img`, `h1`, `body`), no
 *   rule on a class the site's CSS defines (a Bootstrap `.btn` gets Bootstrap's look, not the kit's) and none of the
 *   kit's button classes (`btn`, `btn-lg`: a `<LeadForm>`'s submit button wears the site's classes).
 *
 * Detected from `src/styles.css` alone, so it holds after any edit that keeps those imports.
 */
export const ORIGINAL_CSS_LAYER = 'original';
export const ORIGINAL_CSS_DIR = 'src/original';
const IMPORT_RE = new RegExp(
  String.raw`@import\s+(["'])\./([^"']+\.css)\1\s+layer\(${ORIGINAL_CSS_LAYER}\)`,
  'g',
);

/** The site's own CSS files, as `src/styles.css` imports them. */
export function originalCssPaths(files: ReadonlyMap<string, string>): string[] {
  const styles = files.get(STYLES_PATH);
  if (!styles) return [];
  return [...styles.matchAll(IMPORT_RE)].map((match) => `src/${match[2]!}`);
}

export function usesOriginalCss(files: ReadonlyMap<string, string>): boolean {
  return originalCssPaths(files).length > 0;
}

/** A CSS text as its top-level statements and blocks (strings and comments respected; comments dropped). */
export interface CssBlock {
  prelude: string;
  /** The text between the braces; null for a statement (`@import …;`). */
  body: string | null;
}

export function cssBlocks(text: string): CssBlock[] {
  const out: CssBlock[] = [];
  let prelude = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = stringEnd(text, i);
      prelude += text.slice(i, end + 1);
      i = end;
      continue;
    }
    if (ch === ';') {
      if (prelude.trim()) out.push({ prelude: prelude.trim(), body: null });
      prelude = '';
      continue;
    }
    if (ch === '{') {
      let depth = 1;
      let j = i + 1;
      for (; j < text.length && depth > 0; j += 1) {
        const inner = text[j]!;
        if (inner === '"' || inner === "'") j = stringEnd(text, j);
        else if (inner === '/' && text[j + 1] === '*') {
          const end = text.indexOf('*/', j + 2);
          j = end < 0 ? text.length : end + 1;
        } else if (inner === '{') depth += 1;
        else if (inner === '}') depth -= 1;
      }
      out.push({ prelude: prelude.trim(), body: text.slice(i + 1, j - 1) });
      prelude = '';
      i = j - 1;
      continue;
    }
    if (ch === '}') {
      prelude = '';
      continue;
    }
    prelude += ch;
  }
  if (prelude.trim()) out.push({ prelude: prelude.trim(), body: null });
  return out;
}

function stringEnd(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === quote || text[i] === '\n') return i;
  }
  return text.length - 1;
}

/** Splits a selector list on its top-level commas. */
export function selectorList(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i += 1) {
    const ch = prelude[i]!;
    if (ch === '\\') i += 1;
    else if (ch === '"' || ch === "'") i = stringEnd(prelude, i);
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      out.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(prelude.slice(start).trim());
  return out.filter(Boolean);
}

const CLASS_RE = /\.((?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-]|\P{ASCII})+)/gu;
const NESTED = /^@(?:media|supports|layer|container|scope|document|starting-style)\b/i;

function unescapeCss(name: string): string {
  return name.replaceAll(/\\([0-9a-fA-F]{1,6}\s?|.)/g, (_, ch: string) =>
    /^[0-9a-fA-F]/.test(ch) && ch.trim().length > 1
      ? String.fromCodePoint(Number.parseInt(ch.trim(), 16))
      : ch,
  );
}

/** The class names a selector uses, unescaped (`.md\:flex` is `md:flex`). Attribute values and strings aside. */
export function selectorClasses(selector: string): string[] {
  const bare = selector.replaceAll(/\[[^\]]*\]/g, '').replaceAll(/"[^"]*"|'[^']*'/g, '');
  return [...bare.matchAll(CLASS_RE)].map((match) => unescapeCss(match[1]!));
}

/** Every class the site's own CSS styles. */
export function originalClassNames(files: ReadonlyMap<string, string>): Set<string> {
  const classes = new Set<string>();
  const visit = (blocks: CssBlock[]) => {
    for (const block of blocks) {
      if (block.body === null) continue;
      if (block.prelude.startsWith('@')) {
        if (NESTED.test(block.prelude)) visit(cssBlocks(block.body));
        continue;
      }
      for (const name of selectorClasses(block.prelude)) classes.add(name);
    }
  };
  for (const path of originalCssPaths(files)) {
    visit(cssBlocks(files.get(path) ?? ''));
  }
  return classes;
}

/** The kit's button look: the copied form's submit button takes the site's own instead. */
const KIT_BUTTON = /^btn(?:-|$)/;

/** A selector that only names elements (`h1`, `img`, `*`, `button:hover`): it would reach the copied markup. */
function elementWide(selector: string): boolean {
  if (/^:root\b/.test(selector.trim())) return false;
  return !/[.#[]/.test(selector);
}

/**
 * The kit's CSS for a site that keeps its own: without element-wide rules and without any rule on a class the site's
 * CSS defines. Variables (`:root`), kit-only classes (the lead form's `field-columns`, `hp`) and at-rules stay.
 */
export function kitCssBeside(css: string, classes: ReadonlySet<string>): string {
  const keep = (blocks: CssBlock[]): string =>
    blocks
      .map((block) => {
        if (block.body === null) return `${block.prelude};`;
        if (block.prelude.startsWith('@')) {
          if (!NESTED.test(block.prelude)) return `${block.prelude}{${block.body}}`;
          const inner = keep(cssBlocks(block.body));
          return inner ? `${block.prelude}{${inner}}` : '';
        }
        const selectors = selectorList(block.prelude).filter(
          (selector) =>
            !elementWide(selector) &&
            !selectorClasses(selector).some((name) => classes.has(name) || KIT_BUTTON.test(name)),
        );
        return selectors.length > 0 ? `${selectors.join(',')}{${block.body}}` : '';
      })
      .join('');
  return keep(cssBlocks(css));
}
