import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

interface A11yOptions {
  include?: string;
  exclude?: string[];
}

export async function expectNoA11yViolations(
  page: Page,
  { include, exclude = [] }: A11yOptions = {},
) {
  let builder = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
    'wcag22aa',
  ]);
  if (include) {
    builder = builder.include(include);
  }
  for (const selector of exclude) {
    builder = builder.exclude(selector);
  }

  // Entrance animations fade content in; scanning mid-fade measures half-transparent text as low contrast.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await builder.analyze();
  const summary = violations.map((violation) => `${violation.id}: ${violation.help}`).join('\n');
  expect(violations, summary).toEqual([]);
}
