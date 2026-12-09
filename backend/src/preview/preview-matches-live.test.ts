import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../code/build/site-build.service';
import { sectionsToCode } from '../code/convert/sections-to-code';
import { renderCodeSite } from '../code/publish/render-code-site';
import { syncScaffold } from '../code/scaffold';

/** What only the preview adds: the edit tools' source stamps, and lead forms that can't send. */
function withoutPreviewExtras(html: string): string {
  return html
    .replaceAll(/ data-orngpages-src="[^"]*"/g, '')
    .replaceAll(/<form\b[^>]*data-contact-form[\s\S]*?<\/form>/g, '<form/>');
}

/**
 * PREVIEW-PLAN V3.2: the preview is the live site. The same files rendered for publishing and for the preview give the
 * same pages, byte for byte, once the preview's edit stamps and disabled lead forms are set aside.
 */
describe('preview matches the live site (PREVIEW-PLAN V3.2)', () => {
  it('renders every page identically apart from the edit tools', async () => {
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
    syncScaffold(files);
    const builder = new SiteBuildService();
    const input = {
      files,
      siteUrl: 'https://example.test',
      publishedAt: new Date('2026-09-26T00:00:00Z'),
      formEndpoint: '/_forms/contact',
      siteSettings: FIXTURE_SETTINGS,
      assets: FIXTURE_ASSETS,
    };
    const live = await renderCodeSite(builder, { ...input, mode: 'static' });
    const preview = await renderCodeSite(builder, { ...input, mode: 'preview' });

    expect(preview.files.map((file) => file.path)).toEqual(live.files.map((file) => file.path));
    expect(preview.cspHashes).toEqual(live.cspHashes);
    const pages = live.files.filter((file) => file.contentType.startsWith('text/html'));
    expect(pages.length).toBeGreaterThan(0);
    // The edit tools' stamps are there (the 404 and thank-you shells have nothing to edit).
    expect(preview.files.find((file) => file.path === 'index.html')!.body).toContain(
      'data-orngpages-src',
    );
    for (const page of pages) {
      const previewPage = preview.files.find((file) => file.path === page.path)!;
      expect(withoutPreviewExtras(previewPage.body)).toBe(withoutPreviewExtras(page.body));
    }
  }, 60_000);
});
