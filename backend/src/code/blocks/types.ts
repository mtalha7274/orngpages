/**
 * PROTOTYPE-QUALITY-PLAN PQ5.2: a block is a section of a page, copied into the project as source the AI owns (the way
 * shadcn works). A first build's home page is composed from blocks (PQ5.3, PQ5.4) instead of one fixed template per
 * look, and the AI adds more with `add_block` (PQ5.5).
 */

/** What a block is for: a recipe names the slots of a home page and the blocks allowed in each. */
export type BlockSlot =
  | 'header'
  | 'footer'
  | 'hero'
  | 'services'
  | 'story'
  | 'steps'
  | 'faq'
  | 'contact'
  | 'gallery'
  | 'cta'
  | 'testimonials'
  | 'menu'
  | 'products'
  | 'categories';

/** Which looks a block suits: one made for a soft look (rounded, warm, playful), a sharp one (square, stark, dark), or
 * any (written only with the theme's tokens). */
export type BlockFeel = 'soft' | 'sharp' | 'any';

interface BlockBase {
  /** Stable id (`hero-warm-editorial`, `gallery-grid`). */
  id: string;
  slot: BlockSlot;
  feel: BlockFeel;
  /** What it looks like, for the AI choosing one (`add_block`). */
  description: string;
}

/** A section: one file in `src/sections/`, imported by a page. */
export interface SectionBlock extends BlockBase {
  kind: 'section';
  /** The component's name, also its file (`Hero` → `src/sections/Hero.tsx`). */
  name: string;
  /**
   * The file. Tokens filled when it's placed: `{{photo.N}}` / `{{photo.wide.N}}` (a stock photo, 800 / 1600 px) and
   * `{{alt.N}}` its alt text, numbered within the block; `{{type}}` the kind of business.
   */
  source: string;
  /** Only once the store is on: it reads the store's products (`useQuery`). */
  needsStore?: boolean;
  /** Renders nothing until the AI fills it with the owner's own facts (reviews, a menu), so a starter leaves it out. */
  ownerFacts?: boolean;
}

/** A header or a footer: JSX placed in `src/Layout.tsx`, where `name`, `year` and `pages` are in scope. */
export interface LayoutBlock extends BlockBase {
  kind: 'layout';
  jsx: string;
  /** lucide-react icons the JSX uses. */
  icons: readonly string[];
  /** Other imports the JSX needs, as written in `src/Layout.tsx` (the shipped UI components). */
  imports: readonly string[];
}

export type Block = SectionBlock | LayoutBlock;

/**
 * BUILDER-ENHANCEMENTS EN20: an app screen block, a starting piece for app screens (`render: "app"` pages). Unlike a
 * section it isn't placed on a page: every app look copies it into `src/components/app/` as a component that takes
 * its records as props, so it fits any collection, and the build composes screens from it.
 */
export interface AppScreenBlock {
  /** Stable id (`swipe-deck`). */
  id: string;
  /** The component's name, also its file (`SwipeDeck` → `src/components/app/SwipeDeck.tsx`). */
  name: string;
  /** What it is and how a screen uses it, for the build note. */
  description: string;
  source: string;
}
