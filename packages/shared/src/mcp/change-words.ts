import { z } from 'zod';

/**
 * MCP-FIRST-PLAN MF11.5: what one saved change touched, worked out by code when it's saved (no model): the pages it
 * changed (with the parts of each), pages added or removed, and the site-wide files. A card's words come from these.
 */
export const ChangeFactsSchema = z.object({
  /** Pages whose own file, or a part they use, changed. `parts` are the changed parts' names ("Hero", "Plans"). */
  pages: z
    .array(z.object({ path: z.string(), title: z.string(), parts: z.array(z.string()).optional() }))
    .optional(),
  added: z.array(z.object({ path: z.string(), title: z.string() })).optional(),
  removed: z.array(z.object({ path: z.string(), title: z.string() })).optional(),
  /** `theme.json`: colours and fonts. */
  theme: z.boolean().optional(),
  /** `src/styles.css` and other CSS. */
  styles: z.boolean().optional(),
  /** The layout: header and footer. */
  layout: z.boolean().optional(),
  /** `app/*.json`: the data setup. */
  data: z.boolean().optional(),
  /** The `data-section-id`s it changed (the version's), for "Show on page". */
  sections: z.array(z.string()).optional(),
  /** Files that belong to no page in particular. */
  other: z.number().int().nonnegative().optional(),
});
export type ChangeFacts = z.infer<typeof ChangeFactsSchema>;

/** The most phrases a card shows before "and N more". */
export const CHANGE_WORDS_MAX = 4;

/** "pricing-plans", "PricingPlans" or "pricing_plans" as "Pricing plans". */
export function partName(name: string): string {
  const words = name
    .replace(/\.[a-z]+$/i, '')
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Hero, Plans and FAQ". */
function listed(names: readonly string[]): string {
  return names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** "Home page", or the page's own title when it already says page ("Pricing"). */
function pageName(page: { path: string; title: string }): string {
  if (page.path === '/') return 'Home page';
  return /\bpage$/i.test(page.title) ? page.title : `${page.title} page`;
}

interface MergedChanges {
  added: Map<string, string>;
  removed: Map<string, string>;
  pages: Map<string, { title: string; parts: Set<string>; whole: boolean }>;
  theme: boolean;
  styles: boolean;
  layout: boolean;
  data: boolean;
  other: number;
}

/** All of a card's saved changes as one: a page added then removed is only removed; a whole-page change wins. */
function merge(all: readonly (ChangeFacts | undefined)[]): MergedChanges {
  const merged: MergedChanges = {
    added: new Map(),
    removed: new Map(),
    pages: new Map(),
    theme: false,
    styles: false,
    layout: false,
    data: false,
    other: 0,
  };
  for (const facts of all) {
    if (!facts) continue;
    for (const page of facts.added ?? []) {
      merged.added.set(page.path, page.title);
      merged.removed.delete(page.path);
    }
    for (const page of facts.removed ?? []) {
      merged.removed.set(page.path, page.title);
      merged.added.delete(page.path);
      merged.pages.delete(page.path);
    }
    for (const page of facts.pages ?? []) {
      if (merged.added.has(page.path) || merged.removed.has(page.path)) continue;
      const known = merged.pages.get(page.path) ?? {
        title: page.title,
        parts: new Set<string>(),
        whole: false,
      };
      known.title = page.title;
      if (page.parts && page.parts.length > 0) for (const part of page.parts) known.parts.add(part);
      else known.whole = true;
      merged.pages.set(page.path, known);
    }
    merged.theme ||= facts.theme === true;
    merged.styles ||= facts.styles === true;
    merged.layout ||= facts.layout === true;
    merged.data ||= facts.data === true;
    merged.other += facts.other ?? 0;
  }
  return merged;
}

/**
 * MF11.5: a card's phrases from all its saved changes, merged and in order (pages first): "Pricing page: Hero, Plans",
 * "New page: FAQ", "Colours and fonts", "Shared parts (3 files)". At most `max`, then "and N more".
 */
export function changeWords(
  all: readonly (ChangeFacts | undefined)[],
  max = CHANGE_WORDS_MAX,
): string[] {
  const { added, removed, pages, theme, styles, layout, data, other } = merge(all);
  const words = [
    ...[...added].map(([path, title]) => `New page: ${path === '/' ? 'Home' : title}`),
    ...[...pages].map(([path, page]) => {
      const name = pageName({ path, title: page.title });
      return page.whole || page.parts.size === 0 ? name : `${name}: ${listed([...page.parts])}`;
    }),
    ...[...removed].map(([, title]) => `Removed page: ${title}`),
    ...(layout ? ['Header and footer'] : []),
    ...(theme ? ['Colours and fonts'] : []),
    ...(styles ? ['Site styles'] : []),
    ...(data ? ['Data setup'] : []),
    ...(other > 0 ? [`Shared parts (${other} ${other === 1 ? 'file' : 'files'})`] : []),
  ];
  return words.length > max ? [...words.slice(0, max), `and ${words.length - max} more`] : words;
}

/** "the home page", "the Pricing page": a page's name inside a sentence. */
function pageInSentence(path: string, title: string): string {
  return path === '/' ? 'the home page' : `the ${pageName({ path, title })}`;
}

/** "the FAQ and Contact pages". */
function pagesInSentence(pages: readonly [string, string][]): string {
  if (pages.length === 1) return pageInSentence(...pages[0]!);
  const names = pages.map(([path, title]) =>
    path === '/' ? 'home' : title.replace(/\s+page$/i, ''),
  );
  return `the ${listed(names)} pages`;
}

/** "Created the project": a sentence's first word stays capitalised; the rest are joined in lower case. */
function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** "Created the project and turned on Users.": verb phrases as one sentence. */
export function sentence(phrases: readonly string[]): string {
  if (phrases.length === 0) return '';
  const [first, ...rest] = phrases;
  return `${listed([first!, ...rest.map(lowerFirst)])}.`;
}

/**
 * 2026-12-08 (you: "more human readable"): what the saved changes did, as a sentence an owner reads: "Added the FAQ
 * page and changed the home page, the colours and fonts and the data setup." Names past `max` become "N more things".
 * Empty when the saves carry no facts (older entries).
 */
export function changeSentence(all: readonly (ChangeFacts | undefined)[], max = 5): string {
  const { added, removed, pages, theme, styles, layout, data, other } = merge(all);
  const changed = [
    ...[...pages].map(([path, page]) =>
      page.whole || page.parts.size === 0
        ? pageInSentence(path, page.title)
        : `the ${listed([...page.parts].map((part) => partName(part).toLowerCase()))} on ${pageInSentence(path, page.title)}`,
    ),
    ...(layout ? ['the header and footer'] : []),
    ...(theme ? ['the colours and fonts'] : []),
    ...(styles ? ["the site's styles"] : []),
    ...(data ? ['the data setup'] : []),
    ...(other > 0 ? [other === 1 ? 'a shared file' : `${other} shared files`] : []),
  ];
  const shown =
    changed.length > max
      ? [...changed.slice(0, max - 1), `${changed.length - max + 1} more things`]
      : changed;
  return sentence([
    ...(added.size > 0 ? [`Added ${pagesInSentence([...added])}`] : []),
    ...(shown.length > 0 ? [`Changed ${listed(shown)}`] : []),
    ...(removed.size > 0 ? [`Removed ${pagesInSentence([...removed])}`] : []),
  ]);
}
