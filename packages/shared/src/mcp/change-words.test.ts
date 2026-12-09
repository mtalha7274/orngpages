import { describe, expect, it } from 'vitest';
import { changeWords, partName } from './change-words';

describe('a card in plain words (MCP-FIRST-PLAN MF11.5)', () => {
  it.each([
    ['pricing-plans', 'Pricing plans'],
    ['PricingPlans', 'Pricing plans'],
    ['FAQ.tsx', 'Faq'],
    ['hero_banner', 'Hero banner'],
  ])('names the part %s as %s', (name, expected) => expect(partName(name)).toBe(expected));

  it('says pages first, merging each page over the saves, then the site-wide parts', () => {
    expect(
      changeWords([
        { pages: [{ path: '/pricing', title: 'Pricing', parts: ['Hero'] }], theme: true },
        { pages: [{ path: '/pricing', title: 'Pricing', parts: ['Plans', 'Hero'] }], other: 2 },
        { pages: [{ path: '/', title: 'Home' }], layout: true, other: 1 },
      ]),
    ).toEqual([
      'Pricing page: Hero and Plans',
      'Home page',
      'Header and footer',
      'Colours and fonts',
      'and 1 more',
    ]);
  });

  it('names new and removed pages once, whatever else changed on them', () => {
    expect(
      changeWords([
        { added: [{ path: '/faq', title: 'FAQ' }] },
        { pages: [{ path: '/faq', title: 'FAQ', parts: ['Questions'] }] },
        { removed: [{ path: '/old', title: 'Old offers' }], data: true },
      ]),
    ).toEqual(['New page: FAQ', 'Removed page: Old offers', 'Data setup']);
  });

  it('a page added then removed in the same card is only removed; a whole page change wins over parts', () => {
    expect(
      changeWords([
        { added: [{ path: '/tmp', title: 'Tmp' }] },
        { removed: [{ path: '/tmp', title: 'Tmp' }] },
        { pages: [{ path: '/about', title: 'About page', parts: ['Team'] }] },
        { pages: [{ path: '/about', title: 'About page' }] },
      ]),
    ).toEqual(['About page', 'Removed page: Tmp']);
  });

  it('says nothing for steps without facts (older entries), and counts shared files', () => {
    expect(changeWords([undefined, {}])).toEqual([]);
    expect(changeWords([{ other: 1 }, { styles: true }])).toEqual([
      'Site styles',
      'Shared parts (1 file)',
    ]);
  });
});
