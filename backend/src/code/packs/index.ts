import { STYLES_PATH, THEME_PATH } from '@repo/shared';
import { STARTER_STYLES } from '../convert/sections-to-code';
import { UI_COMPONENT_FILES } from '../ui-components';
import { APP_PACKS } from './app-packs';
import { APP_COMPONENT_NAMES, APP_COMPONENTS_NOTE } from './app-shared';
import { BOLD_DARK } from './bold-dark';
import { CRISP_RETAIL } from './crisp-retail';
import { EVENING_BISTRO } from './evening-bistro';
import { LUXE_MONOCHROME } from './luxe-monochrome';
import { PLAYFUL_ROUNDED } from './playful-rounded';
import { SOFT_BLUSH } from './soft-blush';
import { STURDY_TRADE } from './sturdy-trade';
import { SWISS_MINIMAL } from './swiss-minimal';
import type { DesignPack } from './types';
import { VIVID_MODERN } from './vivid-modern';
import { WARM_EDITORIAL } from './warm-editorial';

export { PACK_VERSION_PREFIX, type DesignPack } from './types';

/** BUILDER-QUALITY-PLAN BQ4: every design pack, one file each. Adding a look is adding it here. */
export const DESIGN_PACKS: readonly DesignPack[] = [
  BOLD_DARK,
  SWISS_MINIMAL,
  WARM_EDITORIAL,
  PLAYFUL_ROUNDED,
  LUXE_MONOCHROME,
  VIVID_MODERN,
  // EN9: four more website looks, aimed at trades, retail, food and beauty.
  STURDY_TRADE,
  CRISP_RETAIL,
  EVENING_BISTRO,
  SOFT_BLUSH,
  ...APP_PACKS,
];

/** A pack by its name, as its version is called. */
export function packNamed(name: string | undefined): DesignPack | null {
  return DESIGN_PACKS.find((pack) => pack.name === name) ?? null;
}

/** The pack standing for a design direction, if there is one yet. */
export function packForDirection(direction: string): DesignPack | null {
  return DESIGN_PACKS.find((pack) => pack.direction === direction) ?? null;
}

/** BQ9: how many of the pack's `fits` words the owner's request uses. */
export function packFit(pack: DesignPack, text: string): number {
  const lower = text.toLowerCase();
  return pack.fits.filter((word) => {
    const stem = word.endsWith('*');
    const escaped = (stem ? word.slice(0, -1) : word).replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(stem ? `\\b${escaped}` : `\\b${escaped}(?:s|es)?\\b`).test(lower);
  }).length;
}

/** The pack of this kind that fits the request best; among equals, the earliest of `preferred` (the random pick).
 * Null when no pack's words appear, so the random pick stands. */
export function bestFitPack(
  kind: DesignPack['kind'],
  text: string,
  preferred: readonly string[],
): DesignPack | null {
  const scored = DESIGN_PACKS.filter((pack) => pack.kind === kind).map((pack) => ({
    pack,
    fit: packFit(pack, text),
    order: preferred.includes(pack.direction)
      ? preferred.indexOf(pack.direction)
      : preferred.length,
  }));
  const best = Math.max(...scored.map((entry) => entry.fit));
  return best > 0
    ? scored.filter((entry) => entry.fit === best).toSorted((a, b) => a.order - b.order)[0]!.pack
    : null;
}

/** K3.8: the website looks a store can start in when nothing the owner sells names one (the trade and the restaurant
 * looks are left to owners who say so). The 2026-11-11 eval: four of five stores got Crisp retail, because "shop",
 * "store" and "sell" counted for it. */
export const STORE_PACK_IDS: readonly string[] = [
  'crisp-retail',
  'swiss-minimal',
  'vivid-modern',
  'warm-editorial',
  'luxe-monochrome',
  'playful-rounded',
  'soft-blush',
  'bold-dark',
];

/** A store's look when none fits its words: the first random direction when it's a store look, else a random one. */
export function storePack(
  directions: readonly string[],
  random: () => number = Math.random,
): DesignPack | null {
  const packs = DESIGN_PACKS.filter((pack) => STORE_PACK_IDS.includes(pack.id));
  return (
    packs.find((pack) => pack.direction === directions[0]) ??
    packs[Math.floor(random() * packs.length)] ??
    null
  );
}

/** The directions a first build of this kind can start from a pack in. */
export function packDirections(kind: DesignPack['kind']): string[] {
  return DESIGN_PACKS.filter((pack) => pack.kind === kind).map((pack) => pack.direction);
}

export interface PackPhoto {
  url: string;
  wideUrl: string;
  alt: string;
}

/** Photo alt text goes both into JSX attributes (`alt="{{alt.0}}"`) and into single-quoted strings (the gallery
 * blocks' photo lists), so it's made safe for both without entities: curly quotes, no backslashes, line breaks, `&` or
 * `<`. A Pexels alt like "Woman's hands" broke the gallery's build before. */
const escapeAttribute = (text: string) =>
  text
    .replaceAll(/[\r\n\\]+/g, ' ')
    .replaceAll("'", '’')
    .replaceAll('"', '”')
    .replaceAll('&', 'and')
    .replaceAll('<', '');
const escapeJsxText = (text: string) => text.replaceAll(/[{}<>]/g, '');

/**
 * BQ4.4: a pack's files as they go into a project: tokens filled (photos in order, reused when there are fewer than
 * slots; an empty `src` when there are none, which the copy lint names), the theme as `theme.json`, the Tailwind
 * stylesheet and the shipped UI components.
 */
export function renderPack(
  pack: DesignPack,
  {
    type,
    photos,
    files: own = pack.files,
  }: { type: string; photos: readonly PackPhoto[]; files?: Readonly<Record<string, string>> },
): Map<string, string> {
  const photo = (index: number): PackPhoto | null =>
    photos.length > 0 ? photos[index % photos.length]! : null;
  const fill = (source: string) =>
    source
      .replaceAll(/\{\{photo\.wide\.(\d+)\}\}/g, (_, n: string) => photo(Number(n))?.wideUrl ?? '')
      .replaceAll(/\{\{photo\.(\d+)\}\}/g, (_, n: string) => photo(Number(n))?.url ?? '')
      .replaceAll(/\{\{alt\.(\d+)\}\}/g, (_, n: string) =>
        escapeAttribute(photo(Number(n))?.alt ?? ''),
      )
      .replaceAll('{{type}}', escapeJsxText(type));
  const files = new Map<string, string>(Object.entries(UI_COMPONENT_FILES));
  files.set(STYLES_PATH, STARTER_STYLES);
  files.set(THEME_PATH, `${JSON.stringify(pack.theme, null, 2)}\n`);
  for (const [path, content] of Object.entries(own)) {
    files.set(path, fill(content));
  }
  return files;
}

/** A first build's look as it was placed: the look, and (a website) the home page's sections composed from blocks. */
export interface AppliedPack extends DesignPack {
  /** The home page's sections in order, by name (`Hero`, `Services`…). */
  sections: readonly string[];
  /** PROTOTYPE-QUALITY-PLAN PQ5.3: what the owner's facts can add later (`add_block`), e.g. a menu or reviews. */
  later: readonly string[];
  /** PQ5.4: the blocks it was composed from (header, footer, then the home page's), for the sameness benchmark. */
  blocks: readonly string[];
}

/** The sections a home page imports, in order (`Hero`, `Services`…). */
export function homeSections(files: ReadonlyMap<string, string>): string[] {
  const home = files.get('src/pages/Home.tsx') ?? '';
  return [...home.matchAll(/^import\s+(\w+)\s+from\s+'\.\.\/sections\/\1';$/gm)].map(
    (match) => match[1]!,
  );
}

const laterLine = (pack: AppliedPack) =>
  pack.later.length > 0
    ? ` Once the owner gives their real ${pack.later.join(' or ')}, add a block for it with add_block; never invent them.`
    : '';

/** BQ4.5: what the planner is told instead of two directions to choose from. */
export function packPlanningLine(pack: AppliedPack): string {
  if (pack.kind === 'app') {
    return `The app already has the "${pack.name}" look: ${pack.description} Its theme, UI components and app components (${APP_COMPONENT_NAMES.join(', ')}) are in place. Plan the screens with them; keep this look.`;
  }
  return `The site already has the "${pack.name}" look (its theme: ${pack.description}) and a home page composed from blocks for this kind of business, in place: a header, a footer and these sections: ${pack.sections.join(', ')}. Plan around them: rewrite every word and photo for this business, and add (add_block), drop or reorder sections as this business needs.${laterLine(pack)}`;
}

/** BQ4.4: what the build is told when the site starts from a pack. An app pack has no sections to show its look, so
 * the build reads its description too (BQ4.7). */
export function packBuildNote(pack: AppliedPack): string {
  if (pack.kind === 'app') {
    return `(The app has the "${pack.name}" look: ${pack.description} Its theme and components are in the files. ${APP_COMPONENTS_NOTE} Build every app screen from them and the UI components; keep this look.)`;
  }
  return `(The site has the "${pack.name}" look, and a home page composed from blocks: its Layout, UI components and sections (${pack.sections.join(', ')}) are in the files below. Keep their look and layouts. Rewrite every word for this business, replace photos that don't fit (search_stock_photos), and add sections from the block library with add_block before writing your own; drop or reorder sections as the plan needs. A section still exactly as it was placed counts as unfinished.${laterLine(pack)})`;
}
