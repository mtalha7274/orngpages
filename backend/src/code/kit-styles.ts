import { SITE_CSS, STORE_CSS } from '@repo/site-components/server';

/** The kit stylesheet plus the store islands' (DY3.3), which sites with a store also get. */
const KIT_CSS = `${SITE_CSS}${STORE_CSS}`;

/** Layout helpers every section uses; their rules say nothing about how one section looks. */
const GENERIC_CLASSES = new Set([
  'section',
  'container',
  'container-narrow',
  'stack',
  'cluster',
  'grid',
  'split',
  'btn',
  'btn-lg',
  'eyebrow',
  'lead',
  'muted',
  'prose',
  'lead-prose',
  'is-centered-text',
  'plain-list',
  'icon',
  'sr-only',
]);

const MAX_CHARS = 1_600;

/** Top-level rules of the kit stylesheet as [selector, declarations]; @media blocks are skipped (layout only). */
const KIT_RULES: [selector: string, body: string][] = (() => {
  const rules: [string, string][] = [];
  let index = 0;
  while (index < KIT_CSS.length) {
    const open = KIT_CSS.indexOf('{', index);
    if (open === -1) {
      break;
    }
    const selector = KIT_CSS.slice(index, open).trim();
    if (selector.startsWith('@')) {
      let depth = 1;
      let cursor = open + 1;
      while (cursor < KIT_CSS.length && depth > 0) {
        depth += KIT_CSS[cursor] === '{' ? 1 : KIT_CSS[cursor] === '}' ? -1 : 0;
        cursor += 1;
      }
      index = cursor;
      continue;
    }
    const close = KIT_CSS.indexOf('}', open);
    rules.push([selector, KIT_CSS.slice(open + 1, close)]);
    index = close + 1;
  }
  return rules;
})();

function classesIn(source: string): Set<string> {
  const classes = new Set<string>();
  for (const match of source.matchAll(/className=["'{`]([^"'}`]*)/g)) {
    for (const name of match[1]!.split(/\s+/)) {
      if (name && !GENERIC_CLASSES.has(name)) {
        classes.add(name);
      }
    }
  }
  return classes;
}

/** Kit classes that are also Tailwind utilities (`sr-only` means the same in both). */
const TAILWIND_NAMES = ['container', 'grid'];

/**
 * The kit CSS behind a section's own classes (`hero-overlay`, `cta-banner.is-image`…). The model only sees the
 * site's files, so without this it can't know that, say, a dark overlay sits over the hero photo, and it keeps
 * restyling a background that never shows. `null` when nothing applies. `maxChars` caps the output (one file's
 * worth by default; `layout_examples` covers every variant of a type, so it passes more). `tailwind`: the site uses
 * Tailwind, so `container` and `grid` are its utilities, not the kit's rules.
 */
export function kitStylesFor(
  source: string,
  maxChars = MAX_CHARS,
  tailwind = false,
): string | null {
  const classes = classesIn(source);
  // BQ3.1: on a Tailwind site these names are Tailwind's utilities, which win over the kit's rules.
  if (tailwind) {
    for (const name of TAILWIND_NAMES) {
      classes.delete(name);
    }
  }
  if (classes.size === 0) {
    return null;
  }
  const lines: string[] = [];
  let length = 0;
  for (const [selector, body] of KIT_RULES) {
    const used = [...selector.matchAll(/\.([\w-]+)/g)].some((match) => classes.has(match[1]!));
    if (!used || selector.startsWith('.site-') || selector.includes(':hover')) {
      continue;
    }
    const line = `${selector}{${body}}`;
    if (length + line.length > maxChars) {
      lines.push('… (more kit rules not shown)');
      break;
    }
    lines.push(line);
    length += line.length;
  }
  return lines.length > 0 ? lines.join('\n') : null;
}
