import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { MAX_SITE_FILES } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from './build/site-build.service';
import { sectionsToCode } from './convert/sections-to-code';
import { runSaveGate } from './save-gate';
import { syncScaffold } from './scaffold';

const PAGES = 20;
const STYLES = 10;

const component = (index: number) => `import './card-${index % STYLES}.css';

export default function Card${index}({ title }: { title: string }) {
  return (
    <article className="card-${index % STYLES} rounded-lg p-4">
      <h3>{title}</h3>
      <p>Card ${index}, written as its own file.</p>
    </article>
  );
}
`;

const css = (index: number) => `.card-${index} {
  border: 1px solid var(--border);
  background: color-mix(in oklab, var(--primary) ${5 + index}%, transparent);
}
`;

function page(index: number, cards: number[]): string {
  return `${cards.map((card) => `import Card${card} from '../components/Card${card}';`).join('\n')}

export default function Page${index}() {
  return (
    <main>
      <h1>Page ${index}</h1>
      ${cards.map((card) => `<Card${card} title="Item ${card}" />`).join('\n      ')}
    </main>
  );
}
`;
}

/**
 * MCP-FIRST-PLAN MF7.3: an outside AI may write as much of the site's own code as the limits allow
 * (`MAX_SITE_FILES`). A site at the limit, with plain CSS beside Tailwind, goes through the whole save gate (syntax,
 * types, bundle, render) in reasonable time. The measured time is printed; the ceiling only catches a big regression.
 */
describe('a site at the file limit (MF7.3)', () => {
  it(`builds and renders ${MAX_SITE_FILES} files through the save gate`, async () => {
    const builder = new SiteBuildService();
    const starter = new Map(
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
    syncScaffold(starter);

    const next = new Map(starter);
    const components = MAX_SITE_FILES - starter.size - PAGES - STYLES;
    expect(components).toBeGreaterThan(100);
    for (let index = 0; index < STYLES; index += 1) {
      next.set(`src/components/card-${index}.css`, css(index));
    }
    for (let index = 0; index < components; index += 1) {
      next.set(`src/components/Card${index}.tsx`, component(index));
    }
    const manifest = JSON.parse(next.get('site.json')!) as { pages: unknown[] };
    const perPage = Math.ceil(components / PAGES);
    for (let index = 0; index < PAGES; index += 1) {
      const cards = Array.from({ length: perPage }, (_, at) => index * perPage + at).filter(
        (card) => card < components,
      );
      next.set(`src/pages/Page${index}.tsx`, page(index, cards));
      manifest.pages.push({
        path: `/page-${index}`,
        file: `src/pages/Page${index}.tsx`,
        title: `Page ${index}`,
      });
    }
    next.set('site.json', JSON.stringify(manifest, null, 2));
    syncScaffold(next);
    expect(next.size).toBeLessThanOrEqual(MAX_SITE_FILES);
    expect(next.size).toBeGreaterThan(MAX_SITE_FILES - 10);

    const started = performance.now();
    const result = await runSaveGate({ builder, current: starter, next, forgiving: false });
    const seconds = (performance.now() - started) / 1000;
    // oxlint-disable-next-line no-console -- MF7.3's measurement, read from the test output
    console.log(`MF7.3: ${next.size} files through the save gate in ${seconds.toFixed(1)} s`);
    expect(result.ok).toBe(true);
    expect(seconds).toBeLessThan(90);
    // Every page rendered, each with all its cards.
    const build = await builder.build(next);
    expect(build.ok).toBe(true);
    expect(build.pages['/page-0']).toContain(`Card ${perPage - 1}, written as its own file.`);
    expect(Object.keys(build.pages).filter((path) => path.startsWith('/page-'))).toHaveLength(
      PAGES,
    );
  }, 180_000);
});
