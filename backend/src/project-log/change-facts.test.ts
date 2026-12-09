import { describe, expect, it } from 'vitest';
import { changeFacts } from './change-facts';

const manifest = (pages: { path: string; file: string; title: string }[]) =>
  JSON.stringify({ name: 'Pool Pros', pages: pages.map((page) => ({ ...page, inNav: true })) });

const HOME = { path: '/', file: 'src/pages/Home.tsx', title: 'Home' };
const PRICING = { path: '/pricing', file: 'src/pages/Pricing.tsx', title: 'Pricing' };
const FAQ = { path: '/faq', file: 'src/pages/Faq.tsx', title: 'FAQ' };

function site(pages = [HOME, PRICING]) {
  return new Map([
    ['site.json', manifest(pages)],
    [
      'src/Layout.tsx',
      "import Nav from './components/Nav';\nexport default function Layout() { return <Nav />; }",
    ],
    ['src/components/Nav.tsx', 'export default function Nav() { return null; }'],
    [
      'src/pages/Home.tsx',
      "import Hero from '../sections/Hero';\nimport Price from '../sections/PricingPlans';\nexport default function Home() { return <><Hero /><Price /></>; }",
    ],
    [
      'src/pages/Pricing.tsx',
      "import Price from '../sections/PricingPlans';\nimport { Card } from '../components/cards';\nexport default function Pricing() { return <Price />; }",
    ],
    ['src/pages/Faq.tsx', 'export default function Faq() { return null; }'],
    ['src/sections/Hero.tsx', ''],
    ['src/sections/PricingPlans.tsx', ''],
    ['src/components/cards/index.tsx', ''],
    ['src/lib/format.ts', ''],
  ]);
}

const changed = (...paths: string[]) => paths.map((path) => ({ path, before: '', after: '' }));

describe("a saved change's facts (MCP-FIRST-PLAN MF11.6)", () => {
  it('names the pages a part is on, and the page whose own file changed', () => {
    expect(
      changeFacts(changed('src/sections/PricingPlans.tsx', 'src/pages/Home.tsx'), site()),
    ).toEqual({
      pages: [
        { path: '/', title: 'Home' },
        { path: '/pricing', title: 'Pricing', parts: ['Pricing plans'] },
      ],
    });
  });

  it('a folder part by its folder, the layout as header and footer, the rest as shared', () => {
    expect(
      changeFacts(
        changed(
          'src/components/cards/index.tsx',
          'src/components/Nav.tsx',
          'src/lib/format.ts',
          'theme.json',
          'src/styles.css',
          'app/schema.json',
        ),
        site(),
      ),
    ).toEqual({
      pages: [{ path: '/pricing', title: 'Pricing', parts: ['Cards'] }],
      layout: true,
      theme: true,
      styles: true,
      data: true,
      other: 1,
    });
  });

  it('a page added or removed in site.json says so, and its own file says nothing more', () => {
    const files = site([HOME, FAQ]);
    expect(
      changeFacts(
        [
          { path: 'site.json', before: manifest([HOME, PRICING]), after: files.get('site.json')! },
          { path: 'src/pages/Faq.tsx', before: null, after: '' },
          { path: 'src/pages/Pricing.tsx', before: '', after: null },
        ],
        files,
      ),
    ).toEqual({
      added: [{ path: '/faq', title: 'FAQ' }],
      removed: [{ path: '/pricing', title: 'Pricing' }],
    });
  });

  it('a broken site.json leaves a count, never a failure', () => {
    const files = new Map([['site.json', '{oops']]);
    expect(changeFacts(changed('src/pages/Home.tsx'), files)).toEqual({ other: 1 });
  });
});
