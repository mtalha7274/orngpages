import { BOLD_DARK, BOLD_DARK_PARTS } from '../packs/bold-dark';
import { CRISP_RETAIL, CRISP_RETAIL_PARTS } from '../packs/crisp-retail';
import { EVENING_BISTRO, EVENING_BISTRO_PARTS } from '../packs/evening-bistro';
import { LUXE_MONOCHROME, LUXE_MONOCHROME_PARTS } from '../packs/luxe-monochrome';
import { PLAYFUL_ROUNDED, PLAYFUL_ROUNDED_PARTS } from '../packs/playful-rounded';
import { SOFT_BLUSH, SOFT_BLUSH_PARTS } from '../packs/soft-blush';
import { STURDY_TRADE, STURDY_TRADE_PARTS } from '../packs/sturdy-trade';
import { SWISS_MINIMAL, SWISS_MINIMAL_PARTS } from '../packs/swiss-minimal';
import type { DesignPack, PackParts } from '../packs/types';
import { VIVID_MODERN, VIVID_MODERN_PARTS } from '../packs/vivid-modern';
import { WARM_EDITORIAL, WARM_EDITORIAL_PARTS } from '../packs/warm-editorial';
import type { Block, LayoutBlock, SectionBlock } from './types';

/** How each look's own parts read, for the AI choosing a block. */
const STYLE: Record<string, string> = {
  'bold-dark': 'big uppercase type, hard edges, high contrast',
  'swiss-minimal': 'a strict grid, plain sans type, thin rules',
  'warm-editorial': 'serif headings, offset photos, soft corners',
  'playful-rounded': 'pill shapes, big rounded cards, friendly icons',
  'luxe-monochrome': 'quiet and refined, lots of space, fine lines',
  'vivid-modern': 'bright gradients, glassy cards, bold buttons',
  'sturdy-trade': 'heavy type, thick rules, a solid offset block',
  'crisp-retail': 'photo-first cards, a highlighter accent, clean rounded edges',
  'evening-bistro': 'large serif type, letter-spaced labels, fine frames',
  'soft-blush': 'arched photos, soft rounded cards, an elegant serif',
};

const SECTIONS: readonly {
  part: Exclude<keyof PackParts, 'layout'>;
  slot: SectionBlock['slot'];
  name: string;
  label: string;
}[] = [
  {
    part: 'hero',
    slot: 'hero',
    name: 'Hero',
    label: 'Hero with a headline, two buttons and a photo',
  },
  {
    part: 'services',
    slot: 'services',
    name: 'Services',
    label: 'What the business offers, as a list',
  },
  {
    part: 'story',
    slot: 'story',
    name: 'About',
    label: 'The story behind the business, with a photo',
  },
  { part: 'steps', slot: 'steps', name: 'Process', label: 'How it works, in three numbered steps' },
  { part: 'faq', slot: 'faq', name: 'Faq', label: 'Questions and answers, opening one at a time' },
  {
    part: 'contact',
    slot: 'contact',
    name: 'Contact',
    label: 'A short intro beside the contact form',
  },
];

/** The `<tag …>…</tag>` element of a Layout source, as written. */
function element(source: string, tag: 'header' | 'footer'): string {
  const start = source.indexOf(`<${tag}`);
  const end = source.indexOf(`</${tag}>`);
  if (start === -1 || end === -1) {
    throw new Error(`The layout has no <${tag}>`);
  }
  return source.slice(start, end + `</${tag}>`.length);
}

function layoutBlock(pack: DesignPack, layout: string, tag: 'header' | 'footer'): LayoutBlock {
  const jsx = element(layout, tag);
  const lucide = /import\s*\{([^}]*)\}\s*from\s*'lucide-react';/.exec(layout)?.[1] ?? '';
  const icons = lucide
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name && new RegExp(`<${name}\\b`).test(jsx));
  const imports = [
    ...layout.matchAll(/^import\s*\{\s*(\w+)\s*\}\s*from\s*'(\.\/components\/[^']+)';$/gm),
  ]
    .filter(([, name]) => new RegExp(`<${name}\\b`).test(jsx))
    .map(([line]) => line);
  return {
    kind: 'layout',
    id: `${tag}-${pack.id}`,
    slot: tag,
    feel: pack.feel ?? 'any',
    description: `${tag === 'header' ? 'Header' : 'Footer'} in the ${pack.name} style: ${STYLE[pack.id]}.`,
    jsx,
    icons,
    imports,
  };
}

function harvest(pack: DesignPack, parts: PackParts): Block[] {
  return [
    layoutBlock(pack, parts.layout, 'header'),
    layoutBlock(pack, parts.layout, 'footer'),
    ...SECTIONS.map(({ part, slot, name, label }): SectionBlock => ({
      kind: 'section',
      id: `${part}-${pack.id}`,
      slot,
      feel: pack.feel ?? 'any',
      name,
      description: `${label}, in the ${pack.name} style: ${STYLE[pack.id]}.`,
      source: parts[part],
    })),
  ];
}

/** PQ5.1/PQ5.2: the website looks' own headers, footers and sections, each now a block any look of its feel can
 * use. Their looks keep only the theme. */
export const HARVESTED_BLOCKS: readonly Block[] = [
  harvest(BOLD_DARK, BOLD_DARK_PARTS),
  harvest(SWISS_MINIMAL, SWISS_MINIMAL_PARTS),
  harvest(WARM_EDITORIAL, WARM_EDITORIAL_PARTS),
  harvest(PLAYFUL_ROUNDED, PLAYFUL_ROUNDED_PARTS),
  harvest(LUXE_MONOCHROME, LUXE_MONOCHROME_PARTS),
  harvest(VIVID_MODERN, VIVID_MODERN_PARTS),
  // EN9: the four looks for trades, retail, food and beauty.
  harvest(STURDY_TRADE, STURDY_TRADE_PARTS),
  harvest(CRISP_RETAIL, CRISP_RETAIL_PARTS),
  harvest(EVENING_BISTRO, EVENING_BISTRO_PARTS),
  harvest(SOFT_BLUSH, SOFT_BLUSH_PARTS),
].flat();
