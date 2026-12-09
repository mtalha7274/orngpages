import type { DesignPack } from '../packs/types';
import { BLOCKS } from './registry';
import type { Recipe } from './recipes';
import type { Block, BlockSlot, LayoutBlock, SectionBlock } from './types';

/** The id a slot's section answers to on the page, for links like `/#contact`. */
const SLOT_ANCHORS: Partial<Record<BlockSlot, string>> = {
  services: 'services',
  story: 'about',
  faq: 'faq',
  gallery: 'gallery',
  contact: 'contact',
};

/** A project's seed (PQ5.4): the same project always composes the same way, two projects rarely do. */
export function seedOf(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

/** mulberry32: a small seeded random. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** The blocks of a slot a look can use: its own feel or any, never one that needs the store or the owner's facts. */
export function blocksFor(slot: BlockSlot, look: DesignPack): Block[] {
  return BLOCKS.filter(
    (block) =>
      block.slot === slot &&
      (block.feel === 'any' || block.feel === look.feel) &&
      !(block.kind === 'section' && (block.needsStore || block.ownerFacts)),
  );
}

/** Numbers a block's photo tokens from `offset`, in the order they first appear. Returns the source and how many. */
export function renumberPhotos(source: string, offset: number): { source: string; photos: number } {
  const order: string[] = [];
  for (const match of source.matchAll(/\{\{(?:photo(?:\.wide)?|alt)\.(\d+)\}\}/g)) {
    if (!order.includes(match[1]!)) {
      order.push(match[1]!);
    }
  }
  const renumbered = source.replaceAll(
    /\{\{(photo(?:\.wide)?|alt)\.(\d+)\}\}/g,
    (_, token: string, n: string) => `{{${token}.${offset + order.indexOf(n)}}}`,
  );
  return { source: renumbered, photos: order.length };
}

function layoutSource(header: LayoutBlock, footer: LayoutBlock): string {
  const icons = [...new Set([...header.icons, ...footer.icons])];
  const imports = [...new Set([...header.imports, ...footer.imports])];
  return [
    "import type { ReactNode } from 'react';",
    "import { Link, usePages, useSite } from '@orngpages/site-kit';",
    ...(icons.length > 0 ? [`import { ${icons.join(', ')} } from 'lucide-react';`] : []),
    ...imports,
    '',
    'export default function Layout({ children }: { children: ReactNode }) {',
    '  const { name, year } = useSite();',
    '  const pages = usePages();',
    '  return (',
    '    <div className="flex min-h-screen flex-col bg-background text-foreground">',
    '      <a',
    '        href="#main"',
    '        className="sr-only rounded-md bg-foreground px-4 py-2 text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"',
    '      >',
    '        Skip to content',
    '      </a>',
    `      ${header.jsx}`,
    '      <main id="main" tabIndex={-1} className="flex-1">',
    '        {children}',
    '      </main>',
    `      ${footer.jsx}`,
    '    </div>',
    '  );',
    '}',
    '',
  ].join('\n');
}

function homeSource(sections: readonly SectionBlock[]): string {
  return [
    ...sections.map((block) => `import ${block.name} from '../sections/${block.name}';`),
    '',
    'export default function Home() {',
    '  return (',
    '    <>',
    ...sections.map((block) => `      <${block.name} />`),
    '    </>',
    '  );',
    '}',
    '',
  ].join('\n');
}

export interface ComposedSite {
  /** `src/Layout.tsx`, `src/pages/Home.tsx` and the sections, photo tokens numbered across the page. */
  files: Map<string, string>;
  /** The blocks used, header and footer first, then the home page's in order. */
  blocks: string[];
  /** Photos the tokens ask for. */
  photos: number;
}

/**
 * PQ5.3/PQ5.4: a home page from the recipe's slots, each filled with a block the look can use, picked by the
 * project's seed (its own header and footer are twice as likely). Links to a section the page doesn't have go to the
 * contact form instead (a store's "Our products" goes to the shop).
 */
export function composeSite(look: DesignPack, recipe: Recipe, seed: number): ComposedSite {
  const random = seeded(seed);
  const pick = <T extends Block>(candidates: T[], favourite?: string): T => {
    const weighted = candidates.flatMap((block) =>
      block.id === favourite ? [block, block] : [block],
    );
    return weighted[Math.floor(random() * weighted.length)]!;
  };
  const layoutPick = (slot: 'header' | 'footer') =>
    pick(blocksFor(slot, look) as LayoutBlock[], `${slot}-${look.id}`);
  const header = layoutPick('header');
  const footer = layoutPick('footer');
  const sections: SectionBlock[] = [];
  for (const { slot, optional } of recipe.slots) {
    const include = !optional || random() < 0.5;
    const candidates = blocksFor(slot, look) as SectionBlock[];
    if (include && candidates.length > 0) {
      sections.push(pick(candidates));
    }
  }
  const anchors = new Set(sections.flatMap((block) => SLOT_ANCHORS[block.slot] ?? []));
  const fixLinks = (source: string) =>
    source.replaceAll(/to="\/#([a-z-]+)"/g, (whole, id: string) =>
      anchors.has(id) ? whole : recipe.kind === 'store' ? 'to="/shop"' : 'to="/#contact"',
    );
  const files = new Map<string, string>();
  files.set('src/Layout.tsx', fixLinks(layoutSource(header, footer)));
  files.set('src/pages/Home.tsx', homeSource(sections));
  let photos = 0;
  for (const block of sections) {
    const placed = renumberPhotos(fixLinks(block.source), photos);
    photos += placed.photos;
    files.set(`src/sections/${block.name}.tsx`, placed.source);
  }
  return { files, blocks: [header.id, footer.id, ...sections.map((block) => block.id)], photos };
}
