import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from './build/site-build.service';
import { sectionsToCode } from './convert/sections-to-code';
import {
  locateElement,
  parseSourceRef,
  removeElement,
  removeSectionUsage,
  type SourceRef,
} from './jsx-locate';

/** The stamp the preview would put on the first `<tag` after `marker` (1-based line/column). */
function refAt(source: string, needle: string, path = 'src/sections/Hero.tsx'): SourceRef {
  const index = source.indexOf(needle);
  const before = source.slice(0, index);
  const line = before.split('\n').length;
  return { path, line, column: index - before.lastIndexOf('\n') };
}

const HERO = `import { LeadForm } from '@orngpages/site-kit';

const items = [
  { title: 'Pet sitting', icon: 'paw' },
  { title: 'Dog walking', icon: 'dog' },
];

function Card({ title }: { title: string }) {
  return <li className="card">{title}</li>;
}

export default function Hero() {
  return (
    <section data-section="hero">
      <div className="media">
        <img src="a.jpg" alt="" />
        <div className="overlay" />
      </div>
      {items.length > 0 && <h2>Services</h2>}
      <ul>
        {items.map((item) => (
          <li key={item.title}>
            <h3>{item.title}</h3>
          </li>
        ))}
      </ul>
      <ol>{items.map((item) => <Card key={item.title} title={item.title} />)}</ol>
      <LeadForm formKey="contact" />
    </section>
  );
}
`;

describe('removeElement', () => {
  it('removes an element from JSX children', () => {
    const out = removeElement(HERO, {
      ref: refAt(HERO, '<div className="overlay"'),
      tag: 'div',
      iteration: null,
    });
    expect(out).not.toContain('overlay');
    expect(out).toContain('<img src="a.jpg"');
  });

  it('turns an element in an expression into null', () => {
    const out = removeElement(HERO, { ref: refAt(HERO, '<h2>'), tag: 'h2', iteration: null });
    expect(out).toContain('{items.length > 0 && null}');
  });

  it('removes a mapped item from its array', () => {
    const out = removeElement(HERO, {
      ref: refAt(HERO, '<li key'),
      tag: 'li',
      iteration: 1,
      text: 'Dog walking',
    });
    expect(out).toContain("'Pet sitting'");
    expect(out).not.toContain("'Dog walking'");
    expect(out).toContain('<li key={item.title}>');
  });

  it('removes the list item behind a same-file component', () => {
    const out = removeElement(HERO, {
      ref: refAt(HERO, '<li className="card"'),
      tag: 'li',
      iteration: 0,
      text: 'Pet sitting',
    });
    expect(out).not.toContain("'Pet sitting'");
  });

  it('refuses a part of every list item', () => {
    expect(() =>
      removeElement(HERO, { ref: refAt(HERO, '<h3>'), tag: 'h3', iteration: 0 }),
    ).toThrow(/part of every item/);
  });

  it('refuses a mapped item whose text no longer matches', () => {
    expect(() =>
      removeElement(HERO, {
        ref: refAt(HERO, '<li key'),
        tag: 'li',
        iteration: 0,
        text: 'Grooming',
      }),
    ).toThrow(/just changed/);
  });

  it('removes a kit component by its forwarded stamp', () => {
    const out = removeElement(HERO, {
      ref: refAt(HERO, '<LeadForm'),
      tag: 'form',
      iteration: null,
    });
    expect(out).not.toContain('<LeadForm formKey');
  });

  it('refuses a stale stamp', () => {
    expect(() =>
      removeElement(HERO, { ref: refAt(HERO, '<img'), tag: 'div', iteration: null }),
    ).toThrow(/just changed/);
  });
});

describe('removeSectionUsage', () => {
  it('removes the section from its page and drops the unused import', () => {
    const page = `import Hero from '../sections/Hero';
import About from '../sections/About';

export default function Home() {
  return (
    <>
      <Hero />
      <About />
    </>
  );
}
`;
    const files = new Map([
      ['src/pages/Home.tsx', page],
      [
        'src/Layout.tsx',
        'export default function Layout({ children }) { return <main>{children}</main>; }',
      ],
      ['src/sections/Hero.tsx', HERO],
    ]);
    const result = removeSectionUsage(files, 'src/sections/Hero.tsx', 'src/pages/Home.tsx');
    expect(result.path).toBe('src/pages/Home.tsx');
    expect(result.content).not.toContain('Hero');
    expect(result.content).toContain('<About />');
  });
});

describe('source stamps (E1)', () => {
  it('stamps preview renders only, and every stamp resolves to its JSX', async () => {
    const files = new Map(
      Object.entries(
        await sectionsToCode(
          {
            theme: THEME_PRESETS[0]!.theme,
            siteSettings: FIXTURE_SETTINGS,
            seo: {},
            sections: DEMO_PAGE_SECTIONS,
            assets: FIXTURE_ASSETS,
          },
          2026,
        ),
      ),
    );
    const builder = new SiteBuildService();
    const preview = await builder.build(files, { mode: 'preview', year: 2026 });
    const published = await builder.build(files, { mode: 'static', year: 2026 });
    expect(preview.ok).toBe(true);
    expect(Object.values(published.pages).join('')).not.toContain('data-orngpages-src');

    const stamps = [
      ...Object.values(preview.pages)
        .join('')
        .matchAll(/<([a-z0-9]+)\b[^>]*?data-orngpages-src="([^"]+)"/g),
    ];
    expect(stamps.length).toBeGreaterThan(50);
    for (const [, tag, stamp] of stamps) {
      const ref = parseSourceRef(stamp!)!;
      expect(locateElement(files.get(ref.path)!, ref, tag!)).not.toBeNull();
    }
  }, 30_000);
});
