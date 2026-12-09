import { describe, expect, it } from 'vitest';
import {
  fixFiles,
  fixRequest,
  MAX_LAYOUT_CHARS,
  pageOutline,
  pagesChanged,
  pagesToCheck,
  parseReview,
} from './site-review';

const files = new Map([
  [
    'site.json',
    JSON.stringify({
      name: 'Blue Lagoon Pools',
      locale: 'en',
      pages: [
        { path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true },
        { path: '/about', file: 'src/pages/About.tsx', title: 'About', inNav: true },
        { path: '/services', file: 'src/pages/Services.tsx', title: 'Services', inNav: true },
        { path: '/faq', file: 'src/pages/Faq.tsx', title: 'FAQ', inNav: true },
      ],
    }),
  ],
  ['src/pages/Home.tsx', "import Hero from '../sections/Hero';"],
  ['src/pages/About.tsx', "import Story from '../sections/Story';"],
  ['src/pages/Services.tsx', "import Hero from '../sections/Hero';"],
  ['src/pages/Faq.tsx', ''],
]);

describe('pagesToCheck (PRODUCT-REVIEW §2.5)', () => {
  it('checks the page a changed file shows up on, not the home page', () => {
    expect(pagesToCheck(files, new Set(['src/sections/Story.tsx']))).toEqual(['/about']);
    expect(pagesToCheck(files, new Set(['src/pages/Faq.tsx']))).toEqual(['/faq']);
  });

  it('puts home first and stops at three', () => {
    expect(pagesToCheck(files, new Set(['src/sections/Hero.tsx']))).toEqual(['/', '/services']);
    expect(pagesToCheck(files, new Set(['src/styles.css']))).toEqual(['/', '/about', '/services']);
  });

  it('lists every changed page, for "checked 3 of 4"', () => {
    expect(pagesChanged(files, new Set(['src/styles.css']))).toEqual([
      '/',
      '/about',
      '/services',
      '/faq',
    ]);
  });

  it('opens five on a first build: home, the shop, then the rest, legal pages last (EN6)', () => {
    const shop = new Map(files);
    shop.set(
      'site.json',
      JSON.stringify({
        name: 'Rig Parts',
        locale: 'en',
        pages: [
          { path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true },
          { path: '/privacy', file: 'src/pages/Privacy.tsx', title: 'Privacy', inNav: false },
          { path: '/about', file: 'src/pages/About.tsx', title: 'About', inNav: true },
          { path: '/cart', file: 'src/pages/Cart.tsx', title: 'Cart', inNav: false },
          { path: '/faq', file: 'src/pages/Faq.tsx', title: 'FAQ', inNav: true },
          { path: '/contact', file: 'src/pages/Contact.tsx', title: 'Contact', inNav: true },
          { path: '/shop', file: 'src/pages/Shop.tsx', title: 'Shop', inNav: true },
        ],
      }),
    );
    expect(pagesToCheck(shop, new Set(['src/styles.css']), { firstBuild: true })).toEqual([
      '/',
      '/shop',
      '/about',
      '/faq',
      '/contact',
    ]);
    expect(pagesToCheck(shop, new Set(['src/styles.css']))).toEqual(['/', '/shop', '/about']);
  });

  it('falls back to the home page', () => {
    expect(pagesToCheck(files, new Set())).toEqual(['/']);
    expect(pagesToCheck(new Map(), new Set(['theme.json']))).toEqual(['/']);
  });
});

describe('parseReview', () => {
  it('reads the reviewer JSON as lines for the builder, most serious first (EN6)', () => {
    expect(
      parseReview(
        '```json\n{"defects":[{"page":"/","section":"Footer","severity":"low","problem":"Tight links","fix":"Add gap-4"},{"page":"/","section":"Hero","file":"src/sections/Hero.tsx","severity":"high","problem":"White text on a pale photo","fix":"Add bg-black/50 to the overlay"}]}\n```',
      )?.defects,
    ).toEqual([
      {
        severity: 'high',
        line: '[high] On /, Hero (src/sections/Hero.tsx): White text on a pale photo Fix: Add bg-black/50 to the overlay',
      },
      { severity: 'low', line: '[low] On /, Footer: Tight links Fix: Add gap-4' },
    ]);
  });

  it('still reads a v2 answer (where, no severity)', () => {
    expect(
      parseReview('{"defects":[{"page":"/","where":"the hero","problem":"Too dark"}]}'),
    ).toEqual({
      defects: [{ severity: 'medium', line: '[medium] On /, the hero: Too dark' }],
      layouts: [],
    });
  });

  it('an empty list is no defects, an unreadable answer is no review (BQ11.1)', () => {
    expect(parseReview('{"defects":[]}')).toEqual({ defects: [], layouts: [] });
    expect(parseReview('Looks great!')).toBeNull();
    expect(parseReview('{"defects": "none"}')).toBeNull();
  });

  it("EN17: reads each page's layout, capped, and hands it to the fix request", () => {
    const review = parseReview(
      JSON.stringify({
        layouts: [
          { page: '/', layout: 'Header: logo left.\n Hero: photo right.' },
          { page: '/shop', layout: 'x'.repeat(2_000) },
        ],
        defects: [{ page: '/', problem: 'Cramped hero' }],
      }),
    )!;
    expect(review.layouts[0]).toBe('/: Header: logo left. Hero: photo right.');
    expect(review.layouts[1]!.length).toBeLessThanOrEqual('/shop: '.length + MAX_LAYOUT_CHARS);
    const request = fixRequest(review.defects, { layouts: review.layouts });
    expect(request).toContain('How the pages look now');
    expect(request).toContain('- /: Header: logo left. Hero: photo right.');
  });

  it('asks for one pass of small fixes, a section rewrite only for high ones', () => {
    const small = fixRequest([{ severity: 'medium', line: 'On /: a problem' }]);
    expect(small).toContain('- On /: a problem');
    expect(small).not.toContain('write_files');
    expect(fixRequest([{ severity: 'high', line: 'On /: broken' }], { bigger: true })).toContain(
      'write_files',
    );
  });

  it('EN13: sends the files the problems name as they are now, since the fix pass continues the run', () => {
    const named = fixFiles(
      new Map([...files, ['src/sections/Story.tsx', 'export default function Story() {}']]),
      [
        { severity: 'high', line: '[high] On /about, Story (src/sections/Story.tsx): cramped' },
        { severity: 'high', line: '[high] On /faq: a link goes nowhere' },
      ],
    );
    expect(named).toContain('--- src/sections/Story.tsx\nexport default function Story() {}');
    expect(named).toContain('--- src/pages/Faq.tsx');
    expect(named).not.toContain('src/pages/Home.tsx');
    expect(fixFiles(files, [{ severity: 'medium', line: 'On the site: a problem' }])).toBe('');
  });

  it('outlines a page by its sections in the order they render', () => {
    const page = new Map([
      ...files,
      [
        'src/pages/Home.tsx',
        "import Hero from '../sections/Hero';\nimport Cta from '../components/Cta';\nexport default () => <><Cta /><Hero /></>;",
      ],
    ]);
    expect(pageOutline(page, '/')).toBe(
      'File src/pages/Home.tsx. Sections, top to bottom: Cta (src/components/Cta.tsx), Hero (src/sections/Hero.tsx).',
    );
  });
});
