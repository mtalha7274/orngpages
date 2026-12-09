import { getSectionDefinition, SECTION_TYPES, SectionSchema } from '@repo/shared';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { SECTION_FIXTURES } from '../fixtures';
import { resolveSectionComponent } from '../registry';
import { renderSite } from '../test/render-site';

describe('section fixtures', () => {
  it('cover every type, variant and fixture kind', () => {
    const expected =
      SECTION_TYPES.flatMap((type) => Object.keys(getSectionDefinition(type).variants)).length * 3;
    expect(SECTION_FIXTURES).toHaveLength(expected);
  });

  it.each(SECTION_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    '%s validates against the shared schema',
    (_name, fixture) => {
      expect(SectionSchema.safeParse(fixture.section).success).toBe(true);
    },
  );
});

describe('section registry', () => {
  it.each(
    SECTION_TYPES.flatMap((type) =>
      Object.keys(getSectionDefinition(type).variants).map((variant) => [type, variant] as const),
    ),
  )('%s/%s has a component', (type, variant) => {
    expect(resolveSectionComponent(type, variant)).not.toBeNull();
  });
});

describe('section components', () => {
  it.each(SECTION_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    '%s renders with no WCAG A/AA violations',
    async (_name, fixture) => {
      const { container } = renderSite([fixture.section]);

      expect(container.querySelector(`[data-section-id="${fixture.section.id}"]`)).not.toBeNull();

      const results = await axe.run(container, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        // jsdom can't compute colors; contrast is covered by theme checks and the Playwright gallery scan.
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual(
        [],
      );
    },
  );
});
