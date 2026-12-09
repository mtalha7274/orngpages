import { describe, expect, it } from 'vitest';
import { DESIGN_PACKS } from '../packs';
import { BLOCKS, composeSite, RECIPES, recipeFor, renumberPhotos, seedOf } from '.';

const LOOKS = DESIGN_PACKS.filter((pack) => pack.kind === 'website');
const count = (slot: string) => BLOCKS.filter((block) => block.slot === slot).length;
/** What a block puts in the project: a section's file, or a header's or footer's JSX. */
const codeOf = (block: (typeof BLOCKS)[number]) =>
  block.kind === 'section' ? block.source : block.jsx;

/** PROTOTYPE-QUALITY-PLAN PQ5: the block library, the recipes and how a home page is composed. */
describe('blocks', () => {
  it('has the first set: unique ids, each section exporting its own component', () => {
    expect(new Set(BLOCKS.map((block) => block.id)).size).toBe(BLOCKS.length);
    expect(count('header')).toBeGreaterThanOrEqual(3);
    expect(count('footer')).toBeGreaterThanOrEqual(3);
    expect(count('hero')).toBeGreaterThanOrEqual(6);
    expect(count('testimonials')).toBe(3);
    expect(count('gallery')).toBeGreaterThanOrEqual(2);
    expect(count('cta')).toBe(3);
    const sections = BLOCKS.flatMap((block) => (block.kind === 'section' ? [block] : []));
    const layout = BLOCKS.flatMap((block) => (block.kind === 'layout' ? [block] : []));
    expect(
      sections.filter((block) => !block.source.includes(`export default function ${block.name}(`)),
    ).toEqual([]);
    expect(layout.filter((block) => !new RegExp(`^<${block.slot}[\\s>]`).test(block.jsx))).toEqual(
      [],
    );
  });

  it('never ships invented reviews or prices: those blocks start empty', () => {
    const facts = BLOCKS.filter(
      (candidate) => candidate.slot === 'testimonials' || candidate.slot === 'menu',
    );
    expect(facts.length).toBe(5);
    expect(
      facts.filter(
        (block) =>
          !(block.kind === 'section' && block.ownerFacts) || !/\[\] = \[\];/.test(codeOf(block)),
      ),
    ).toEqual([]);
  });

  it('picks the recipe for the kind of business', () => {
    expect(recipeFor('a bakery in Lahore that sells cakes online', true).kind).toBe('store');
    expect(recipeFor('A cosy cafe with brunch', false).kind).toBe('restaurant');
    expect(recipeFor('hair and nail salon', false).kind).toBe('salon');
    expect(recipeFor('wedding venue in the hills', false).kind).toBe('events');
    expect(recipeFor('freelance photographer', false).kind).toBe('portfolio');
    expect(recipeFor('Pool cleaning in Phoenix', false).kind).toBe('service');
  });

  it('numbers photos across the page in order of appearance', () => {
    expect(renumberPhotos('{{photo.wide.0}} {{alt.0}} {{photo.2}} {{alt.2}}', 3)).toEqual({
      source: '{{photo.wide.3}} {{alt.3}} {{photo.4}} {{alt.4}}',
      photos: 2,
    });
  });

  it.each(LOOKS.flatMap((look) => RECIPES.map((recipe) => [look.id, recipe.kind] as const)))(
    '%s, %s: composes a home page whose links all land, from blocks that suit the look',
    (lookId, kind) => {
      const look = LOOKS.find((candidate) => candidate.id === lookId)!;
      const recipe = RECIPES.find((candidate) => candidate.kind === kind)!;
      const site = composeSite(look, recipe, seedOf(`${lookId}-${kind}`));
      const home = site.files.get('src/pages/Home.tsx')!;
      const sections = [...home.matchAll(/<(\w+) \/>/g)].map((match) => match[1]!);
      // EN15.D2: a store's home page has no sections: the store recipe makes it the shop.
      expect(sections[0]).toBe(kind === 'store' ? undefined : 'Hero');
      expect(sections.at(-1)).toBe(kind === 'store' ? undefined : 'Contact');
      expect(sections.filter((name) => !site.files.has(`src/sections/${name}.tsx`))).toEqual([]);
      const ids = new Set(
        [...site.files.values()].flatMap((source) =>
          [...source.matchAll(/\bid="([a-z-]+)"/g)].map((m) => m[1]!),
        ),
      );
      for (const source of site.files.values()) {
        for (const [, id] of source.matchAll(/to="\/#([a-z-]+)"/g)) {
          expect(ids.has(id!), `/#${id}`).toBe(true);
        }
      }
      for (const id of site.blocks) {
        const block = BLOCKS.find((candidate) => candidate.id === id)!;
        expect([look.feel, 'any']).toContain(block.feel);
        expect(block.kind === 'section' && (block.needsStore || block.ownerFacts)).toBeFalsy();
      }
      const tokens = [
        ...new Set(
          [...[...site.files.values()].join('\n').matchAll(/\{\{photo(?:\.wide)?\.(\d+)\}\}/g)].map(
            (m) => Number(m[1]),
          ),
        ),
      ];
      expect(tokens.toSorted((a, b) => a - b)).toEqual([...Array(site.photos).keys()]);
    },
  );

  it('PQ5.4: the same project composes the same way; different projects mostly do not', () => {
    const look = LOOKS[0]!;
    const recipe = recipeFor('a bakery', true);
    expect(composeSite(look, recipe, 7).blocks).toEqual(composeSite(look, recipe, 7).blocks);
    const orders = new Set(
      Array.from({ length: 20 }, (_, index) =>
        composeSite(look, recipe, seedOf(`project-${index}`)).blocks.join(),
      ),
    );
    expect(orders.size).toBeGreaterThanOrEqual(10);
  });
});
