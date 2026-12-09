import type { Theme } from '@repo/shared';

/**
 * BUILDER-QUALITY-PLAN BQ4.1: a design pack, the taste written once instead of paid for on every build. A first build
 * starts from one (BQ4.4): its theme and files are copied in before the first model call, and the build adapts them
 * (every word and photo for this business), so even a short build looks designed.
 */
export interface DesignPack {
  /** Stable id (`vivid-modern`). */
  id: string;
  /** Shown to the owner in the version history ("Design pack: Vivid modern"). */
  name: string;
  kind: 'website' | 'app';
  /** The design direction it stands for, one of `DESIGN_DIRECTIONS` / `APP_DESIGN_DIRECTIONS`. */
  direction: string;
  /** For the planner and the build: what makes this look this look (type, colour, layout, detail). */
  description: string;
  /** BQ9: words in the owner's request this look suits (a vibe, a kind of business). Whole words (a plural too); one
   * ending in `*` is a stem (`electric*` finds "electrician"). The best fit is chosen; the random pick breaks ties. */
  fits: readonly string[];
  theme: Theme;
  /** Pexels searches tried, in order, after the business's own type, when filling the photo slots. */
  photoQueries: readonly string[];
  /** PROTOTYPE-QUALITY-PLAN PQ5.4: which blocks suit a website look (`code/blocks`): soft (rounded, warm, playful) or
   * sharp (square, stark, dark). Apps leave it out. */
  feel?: 'soft' | 'sharp';
  /**
   * Files by path. A website look has none since PQ5.6: its site is composed from blocks (`code/blocks`). Tokens filled when the pack is applied: `{{photo.N}}` / `{{photo.wide.N}}` (a stock photo, 800 /
   * 1600 px) and `{{alt.N}}` its alt text, `{{type}}` the kind of business ("Pool cleaning").
   */
  files: Readonly<Record<string, string>>;
}

/** The version a pack is applied in is called this, so later checks can find it. */
export const PACK_VERSION_PREFIX = 'Design pack: ';

/** PROTOTYPE-QUALITY-PLAN PQ5.2: a website look's own layout and sections, which become blocks. */
export interface PackParts {
  /** The Layout source: its `<header>` and `<footer>` become a header and a footer block. */
  layout: string;
  hero: string;
  services: string;
  story: string;
  steps: string;
  faq: string;
  contact: string;
}
