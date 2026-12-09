import type { BlockSlot } from './types';

/** PROTOTYPE-QUALITY-PLAN PQ5.3: the kinds of business a home page is composed for. */
export type RecipeKind = 'store' | 'restaurant' | 'service' | 'salon' | 'portfolio' | 'events';

export interface Recipe {
  kind: RecipeKind;
  /** The home page's slots in order. An optional one is in or out by the project's seed (PQ5.4). */
  slots: readonly { slot: BlockSlot; optional?: true }[];
  /** Slots of the owner's own facts (reviews, a menu): never in the starter, added with `add_block` once given. */
  later: readonly BlockSlot[];
  /** Words in the owner's request this kind fits: whole words (a plural too), or a stem ending in `*`. */
  words: readonly string[];
}

/**
 * BUILDER-ENHANCEMENTS EN15.D2/EN16: a store is product first. Its home page has no sections of its own: the store
 * recipe makes it the shop (`storeRecipeEdits`), with no landing page or contact form in front of the products.
 */
export const RECIPES: readonly Recipe[] = [
  {
    kind: 'store',
    slots: [],
    later: ['testimonials'],
    words: [],
  },
  {
    kind: 'restaurant',
    slots: [
      { slot: 'hero' },
      { slot: 'story' },
      { slot: 'gallery' },
      { slot: 'cta', optional: true },
      { slot: 'contact' },
    ],
    later: ['menu', 'testimonials'],
    words: [
      'restaurant',
      'cafe',
      'café',
      'coffee',
      'bakery',
      'bistro',
      'diner',
      'pizza*',
      'bar',
      'pub',
      'tea',
      'deli',
      'kitchen',
      'catering',
      'caterer',
      'food',
      'brunch',
      'takeaway',
      'grill',
      'dessert*',
    ],
  },
  {
    kind: 'salon',
    slots: [
      { slot: 'hero' },
      { slot: 'services' },
      { slot: 'gallery' },
      { slot: 'story' },
      { slot: 'faq', optional: true },
      { slot: 'contact' },
    ],
    later: ['menu', 'testimonials'],
    words: [
      'salon',
      'barber*',
      'spa',
      'nail*',
      'beauty',
      'massage',
      'lash*',
      'brow*',
      'hair*',
      'yoga',
      'pilates',
      'gym',
      'fitness',
      'trainer',
      'clinic',
      'dentist',
      'therap*',
      'physio*',
      'tattoo*',
      'groom*',
      'wellness',
    ],
  },
  {
    kind: 'portfolio',
    slots: [
      { slot: 'hero' },
      { slot: 'gallery' },
      { slot: 'story' },
      { slot: 'services' },
      { slot: 'cta', optional: true },
      { slot: 'contact' },
    ],
    later: ['testimonials'],
    words: [
      'photograph*',
      'designer',
      'artist',
      'portfolio',
      'illustrat*',
      'architect*',
      'creative',
      'freelance*',
      'writer',
      'musician',
      'videograph*',
      'painter',
      'studio',
      'interior*',
    ],
  },
  {
    kind: 'events',
    slots: [
      { slot: 'hero' },
      { slot: 'services' },
      { slot: 'gallery' },
      { slot: 'steps' },
      { slot: 'faq' },
      { slot: 'contact' },
    ],
    later: ['testimonials'],
    words: [
      'wedding*',
      'event*',
      'party',
      'parties',
      'venue',
      'dj',
      'conference*',
      'festival*',
      'florist',
      'planner',
    ],
  },
  {
    kind: 'service',
    slots: [
      { slot: 'hero' },
      { slot: 'services' },
      { slot: 'steps' },
      { slot: 'story' },
      { slot: 'faq', optional: true },
      { slot: 'cta', optional: true },
      { slot: 'contact' },
    ],
    later: ['testimonials', 'menu'],
    words: [],
  },
];

const wordMatches = (word: string, lower: string) => {
  const stem = word.endsWith('*');
  const escaped = (stem ? word.slice(0, -1) : word).replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(stem ? `\\b${escaped}` : `\\b${escaped}(?:s|es)?\\b`).test(lower);
};

/** The recipe for a request: a store when the owner sells online, else the kind whose words it uses most, else a
 * service business (the most common small business). */
export function recipeFor(text: string, store: boolean): Recipe {
  const byKind = (kind: RecipeKind) => RECIPES.find((recipe) => recipe.kind === kind)!;
  if (store) {
    return byKind('store');
  }
  const lower = text.toLowerCase();
  const scored = RECIPES.map((recipe) => ({
    recipe,
    fit: recipe.words.filter((word) => wordMatches(word, lower)).length,
  }));
  const best = Math.max(...scored.map((entry) => entry.fit));
  return best > 0 ? scored.find((entry) => entry.fit === best)!.recipe : byKind('service');
}
