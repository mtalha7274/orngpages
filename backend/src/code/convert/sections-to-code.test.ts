import { SiteRenderer } from '@repo/site-components';
import type { Section } from '@repo/shared';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_KINDS,
  FIXTURE_SETTINGS,
  SECTION_FIXTURES,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { serialize, parseFragment } from 'parse5';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../build/site-build.service';
import { sectionsToCode } from './sections-to-code';

const theme = THEME_PRESETS[0]!.theme;
const snapshot = {
  theme,
  siteSettings: FIXTURE_SETTINGS,
  seo: {},
  sections: DEMO_PAGE_SECTIONS,
  assets: FIXTURE_ASSETS,
};

/** Parse + re-serialize so attribute quoting and entity escaping don't count as differences. */
function normalize(html: string): string {
  // Form field ids are internal (label ↔ input); the kit prefixes them by form key instead of section id.
  // Header/footer links point at `/#s-…` so they work from every page.
  return serialize(parseFragment(html))
    .replaceAll('href="/#s-', 'href="#s-')
    .replaceAll(/f-[a-z0-9-]+?-(company|name|email|phone|message|preview-note)\b/g, 'f-$1');
}

function sectionHtml(html: string): string[] {
  return [
    ...html.matchAll(
      /<(section|header|footer|div)[^>]* data-section-id="[^"]+"[\s\S]*?(?=<(?:section|header|footer|div)[^>]* data-section-id=|<\/main>|$)/g,
    ),
  ].map((match) => match[0]);
}

async function roundTrip(sections: readonly Section[]) {
  const input = { ...snapshot, sections };
  const files = await sectionsToCode(input, 2026);
  const build = await new SiteBuildService().build(new Map(Object.entries(files)), {
    mode: 'static',
    year: 2026,
  });
  expect(build.diagnostics).toEqual([]);
  expect(build.ok).toBe(true);

  let original = renderToStaticMarkup(
    createElement(SiteRenderer, {
      mode: 'static',
      theme,
      siteSettings: FIXTURE_SETTINGS,
      sections,
      assets: FIXTURE_ASSETS,
      includeThemeStyle: false,
      year: 2026,
    }),
  );
  const visible = sections
    .filter((section) => section.isVisible)
    .toSorted((a, b) => a.order - b.order);
  const counts = new Map<string, number>();
  for (const section of visible) {
    const count = (counts.get(section.type) ?? 0) + 1;
    counts.set(section.type, count);
    original = original.replaceAll(
      section.id,
      count === 1 ? section.type : `${section.type}-${count}`,
    );
  }

  const converted = sectionHtml(normalize(build.pages['/']!));
  const expected = sectionHtml(normalize(original));
  expect(converted.length).toBe(expected.length);
  for (const [index, html] of converted.entries()) {
    expect(html).toBe(expected[index]);
  }
  return build;
}

describe('sectionsToCode (C4.2 round trip)', () => {
  it('renders the demo site exactly like the section-era renderer', async () => {
    const build = await roundTrip(DEMO_PAGE_SECTIONS);
    expect(build.formKeys).toEqual(['quote']);
  }, 30_000);

  it.each(FIXTURE_KINDS)(
    'renders every section variant (%s content) identically',
    async (kind) => {
      const sections = SECTION_FIXTURES.filter((fixture) => fixture.kind === kind).map(
        (fixture, order) => Object.assign(structuredClone(fixture.section), { order }),
      );
      const build = await roundTrip(sections);
      expect(build.ok).toBe(true);
    },
    30_000,
  );
});
