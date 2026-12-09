import { themeContrastIssues, ThemeSchema } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { APP_DESIGN_DIRECTIONS, DESIGN_DIRECTIONS } from '../../agent/runner/stages/plan';
import { composeSite, RECIPES, seedOf } from '../blocks';
import { copyProblems } from '../copy-lint';
import {
  bestFitPack,
  type DesignPack,
  DESIGN_PACKS,
  packForDirection,
  renderPack,
  STORE_PACK_IDS,
  storePack,
} from '.';

const photos = [0, 1, 2, 3].map((index) => ({
  url: `https://images.pexels.com/photos/${index}/a.jpeg?w=800`,
  wideUrl: `https://images.pexels.com/photos/${index}/a.jpeg?w=1600`,
  alt: `Photo ${index}`,
}));

/** A website look's files as a first build places them (PQ5: composed from blocks, here for a service business). */
const composed = (pack: DesignPack) =>
  pack.kind === 'website'
    ? {
        files: Object.fromEntries(
          composeSite(
            pack,
            RECIPES.find((recipe) => recipe.kind === 'service')!,
            seedOf(pack.id),
          ).files,
        ),
      }
    : {};

describe('design packs (BQ4)', () => {
  it.each(DESIGN_PACKS.map((pack) => [pack.id, pack] as const))(
    '%s: a valid, readable theme and finished copy',
    (_, pack) => {
      expect(ThemeSchema.safeParse(pack.theme).success).toBe(true);
      expect(themeContrastIssues(pack.theme.colors)).toEqual([]);
      const files = renderPack(pack, { type: 'Pool cleaning', photos, ...composed(pack) });
      expect(copyProblems(files)).toEqual([]);
      expect([...files.values()].join('\n')).not.toMatch(/\{\{[a-z.0-9]+\}\}/);
      expect(files.get('src/styles.css')).toContain('@import "tailwindcss";');
    },
  );

  it('stands for one direction each, from the directions the prompts name', () => {
    const directions: string[] = [...DESIGN_DIRECTIONS, ...APP_DESIGN_DIRECTIONS];
    for (const pack of DESIGN_PACKS) {
      expect(directions).toContain(pack.direction);
      expect(packForDirection(pack.direction)).toBe(pack);
    }
    expect(new Set(DESIGN_PACKS.map((pack) => pack.direction)).size).toBe(DESIGN_PACKS.length);
  });

  it('leaves photo slots empty, for the fix pass to fill, when no photos were found', () => {
    const files = renderPack(DESIGN_PACKS[0]!, {
      type: 'Bakery',
      photos: [],
      ...composed(DESIGN_PACKS[0]!),
    });
    expect(copyProblems(files).some((problem) => problem.includes('a placeholder image'))).toBe(
      true,
    );
  });

  // BQ9: the 2026-10-18 benchmark's requests, which a random pick gave Playful rounded ("modern and a bit upscale").
  it.each([
    [
      'website',
      'my hair salon, Studio Nine. It should feel modern and a bit upscale.',
      'luxe-monochrome',
    ],
    // EN9: trades have their own look since 2026-11-09 (it was Vivid modern).
    [
      'website',
      "I'm an electrician in Leeds. Rewires, fuse box upgrades and EV charger installs.",
      'sturdy-trade',
    ],
    [
      'website',
      'our family Italian restaurant, Nonna Rosa. Show the menu and our story.',
      'warm-editorial',
    ],
    ['website', 'I make hand-poured soy candles and want an online store.', 'warm-editorial'],
    // EN9: the looks for trades, retail, food and beauty.
    ['website', 'Roofing and guttering for homes in Bristol', 'sturdy-trade'],
    ['website', 'We do weekly pool cleaning and repairs', 'vivid-modern'],
    ['website', 'an online store for our streetwear and accessories', 'crisp-retail'],
    ['website', 'A small tapas restaurant and wine bar', 'evening-bistro'],
    ['website', 'a nail and lash studio, calm and gentle', 'soft-blush'],
    [
      'app',
      'an app for my book club: members suggest books and vote on the next read',
      'soft-neutral',
    ],
    // BQ4.7: the two looks added after the first real dating app.
    ['app', 'Build a dating app with matching and chat', 'bright-social'],
    ['app', 'a members app for my gym: book classes and see my pass', 'brand-bold'],
    // EN20: a cheerful phone-first look and a dense team tool.
    ['app', 'a flashcard app so my kids can learn spelling with a daily streak', 'sunny-pop'],
    ['app', 'an internal dispatch tool: work orders, technicians and their shifts', 'ops-console'],
  ] as const)('a %s request gets the pack its words fit: %s', (kind, request, id) => {
    expect(bestFitPack(kind, request, [])?.id).toBe(id);
  });

  // K3.8: the 2026-11-11 eval's stores, four of five Crisp retail since "shop", "store" and "sell" counted for it.
  it.each([
    ['a cake shop selling birthday cakes and cupcakes online', 'warm-editorial'],
    ['an online store for designer handbags and leather goods', 'luxe-monochrome'],
    ['sell phone cases and electronics online', 'crisp-retail'],
    ['a shop for baby clothes and plush toys', 'playful-rounded'],
    ['a store for skate decks and vinyl', 'bold-dark'],
  ] as const)('a store is looked at by what it sells: %s', (request, id) => {
    expect(bestFitPack('website', request, [])?.id).toBe(id);
  });

  it('gives a store that names nothing it sells a store look, by chance', () => {
    expect(bestFitPack('website', 'I want an online store to sell my products', [])).toBeNull();
    expect(storePack(['crisp Swiss minimal', 'bold high-contrast dark'])?.id).toBe('swiss-minimal');
    const picked = new Set(
      [0, 0.2, 0.4, 0.6, 0.8, 0.99].map((n) => storePack(['sturdy trade'], () => n)?.id),
    );
    expect(picked.size).toBeGreaterThan(3);
    expect([...picked].every((id) => STORE_PACK_IDS.includes(id!))).toBe(true);
  });

  it('matches whole words, so "funeral" and "lawn" pick nothing, and leaves a request with no fit to chance', () => {
    expect(bestFitPack('website', 'A funeral home with a lawn', [])).toBeNull();
    expect(bestFitPack('website', 'Windows and doors', ['warm editorial'])).toBeNull();
    expect(
      bestFitPack('website', 'Fun parties and a cosy family cafe', ['warm editorial'])?.id,
    ).toBe('warm-editorial');
  });
});
