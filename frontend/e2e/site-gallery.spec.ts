/* oxlint-disable no-await-in-loop -- screenshots are taken one section at a time on the same page */
import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './support/a11y';

// A light and a dark theme so contrast problems show up in both directions.
const PRESETS = ['fresh-water', 'midnight-premium'];
const SNAPSHOT_WIDTHS = [375, 1280];

test.describe('site section gallery', () => {
  test.skip(
    ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
    'Runs once, in desktop Chromium',
  );

  for (const preset of PRESETS) {
    test(`every section variant passes axe (${preset})`, async ({ page }) => {
      await page.goto(`/gallery.html?preset=${preset}&kind=typical`);
      await expect(page.locator('[data-section-type="footer"]').last()).toBeVisible();
      await expectNoA11yViolations(page);
    });

    for (const width of SNAPSHOT_WIDTHS) {
      test(`visual snapshots (${preset}, ${width}px)`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/gallery.html?preset=${preset}&kind=typical`);
        await expect(page.locator('[data-section-type="footer"]').last()).toBeAttached();
        await page.evaluate(async () => {
          for (const image of document.querySelectorAll('img')) {
            image.loading = 'eager';
          }
          await document.fonts.ready;
          await Promise.all(
            [...document.images].map((image) => image.decode().catch(() => undefined)),
          );
        });

        const ids = await page
          .locator('[data-section-id]')
          .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute('data-section-id') ?? ''),
          );
        expect(ids.length).toBeGreaterThan(20);

        for (const id of ids) {
          await expect(page.locator(`[data-section-id="${id}"]`)).toHaveScreenshot(
            `${preset}-${width}-${id}.png`,
            {
              animations: 'disabled',
              maxDiffPixelRatio: 0.01,
            },
          );
        }
      });
    }
  }
});
