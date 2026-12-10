import { createHash } from 'node:crypto';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../build/site-build.service';
import { sectionsToCode } from '../convert/sections-to-code';
import { syncScaffold } from '../scaffold';
import { renderCodeSite } from './render-code-site';

async function fixtureFiles(): Promise<Map<string, string>> {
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
  return files;
}

const digest = (body: string) => createHash('sha256').update(body).digest('hex').slice(0, 16);

/**
 * ORNGBOT-PLAN OB10.4: what a published site is, pinned before the chat assistant's popup could be added to it. A site
 * without the assistant must render exactly these files, byte for byte, with the same CSP hashes and forms. Recorded
 * on 2026-10-26 from the code before OB10.3; a change here means every site's output changed.
 */
describe('published site output (golden, ORNGBOT-PLAN OB10.4)', () => {
  it.each(['static', 'preview'] as const)(
    'is unchanged for a site without the assistant (%s)',
    async (mode) => {
      const result = await renderCodeSite(new SiteBuildService(), {
        files: await fixtureFiles(),
        siteUrl: 'https://example.test',
        publishedAt: new Date('2026-09-26T00:00:00Z'),
        formEndpoint: '/_forms/contact',
        siteSettings: FIXTURE_SETTINGS,
        assets: FIXTURE_ASSETS,
        mode,
      });
      expect({
        files: Object.fromEntries(result.files.map((file) => [file.path, digest(file.body)])),
        cspHashes: result.cspHashes,
        forms: result.forms,
      }).toMatchSnapshot();
    },
    60_000,
  );

  it('adds only the popup script and its own origin to a site with the assistant', async () => {
    const input = {
      files: await fixtureFiles(),
      siteUrl: 'https://example.test',
      publishedAt: new Date('2026-09-26T00:00:00Z'),
      formEndpoint: '/_forms/contact',
      siteSettings: FIXTURE_SETTINGS,
      assets: FIXTURE_ASSETS,
    };
    const builder = new SiteBuildService();
    const without = await renderCodeSite(builder, input);
    const withBot = await renderCodeSite(builder, {
      ...input,
      assistant: { publicId: 'b_7KQ2M9xxab', frameOrigin: 'https://widget.example.test' },
    });
    const tag = '<script src="/_bot/v1.js" defer data-orngpages-bot="b_7KQ2M9xxab"></script>';
    // SECURITY-FIXES-PLAN SF8.5: and the widget host's frame (the popup's human check).
    expect(withBot.cspHashes).toEqual({
      ...without.cspHashes,
      self: true,
      frames: ['https://widget.example.test'],
    });
    expect(withBot.files.map((file) => file.path)).toEqual(without.files.map((file) => file.path));
    for (const file of withBot.files) {
      const before = without.files.find((other) => other.path === file.path)!.body;
      expect(file.body).toBe(
        file.contentType.startsWith('text/html')
          ? before.replace('</body></html>', `${tag}</body></html>`)
          : before,
      );
    }
    // The preview never loads the popup.
    const preview = await renderCodeSite(builder, {
      ...input,
      mode: 'preview',
      assistant: { publicId: 'b_7KQ2M9xxab' },
    });
    expect(preview.files.some((file) => file.body.includes('/_bot/v1.js'))).toBe(false);
  }, 60_000);

  it("loads another server's popup from there, with its origins in the CSP (OPEN-SOURCE-PLAN OS0.7)", async () => {
    const input = {
      files: await fixtureFiles(),
      siteUrl: 'https://example.test',
      publishedAt: new Date('2026-09-26T00:00:00Z'),
      formEndpoint: '/_forms/contact',
      siteSettings: FIXTURE_SETTINGS,
      assets: FIXTURE_ASSETS,
    };
    const builder = new SiteBuildService();
    const without = await renderCodeSite(builder, input);
    const withBot = await renderCodeSite(builder, {
      ...input,
      assistant: {
        publicId: 'b_7KQ2M9xxab',
        frameOrigin: 'https://widget.bot.test',
        script: 'https://widget.bot.test/_bot/v1.js',
        origins: ['https://widget.bot.test', 'https://api.bot.test'],
      },
    });
    const tag =
      '<script src="https://widget.bot.test/_bot/v1.js" defer data-bot="b_7KQ2M9xxab"></script>';
    expect(withBot.cspHashes).toEqual({
      ...without.cspHashes,
      frames: ['https://widget.bot.test'],
      widget: ['https://widget.bot.test', 'https://api.bot.test'],
    });
    const home = withBot.files.find((file) => file.path === 'index.html')!;
    expect(home.body).toBe(
      without.files
        .find((file) => file.path === 'index.html')!
        .body.replace('</body></html>', `${tag}</body></html>`),
    );
  }, 60_000);

  it('adds only the report link, at the end of every page of a free site (SECURITY-FIXES-PLAN SF2.1)', async () => {
    const input = {
      files: await fixtureFiles(),
      siteUrl: 'https://example.test',
      publishedAt: new Date('2026-09-26T00:00:00Z'),
      formEndpoint: '/_forms/contact',
      siteSettings: FIXTURE_SETTINGS,
      assets: FIXTURE_ASSETS,
    };
    const builder = new SiteBuildService();
    const without = await renderCodeSite(builder, input);
    const url = 'https://app.example.test/report?site=example.test';
    const link = `<p data-orngpages-report="" style="margin:0;padding:20px 16px 24px;text-align:center;font-size:12px;line-height:1.5"><a href="${url}" target="_blank" rel="nofollow noopener" style="color:inherit;opacity:0.6;text-decoration:underline;text-underline-offset:2px">Report abuse</a></p>`;
    const free = await renderCodeSite(builder, { ...input, reportLink: { url, everyPage: true } });
    expect(free.cspHashes).toEqual(without.cspHashes);
    for (const file of free.files) {
      const before = without.files.find((other) => other.path === file.path)!.body;
      expect(file.body).toBe(
        file.contentType.startsWith('text/html')
          ? before.replace('<script>', `${link}<script>`)
          : before,
      );
    }
    // A paid site without a store: no page has it. The preview never does.
    const paid = await renderCodeSite(builder, { ...input, reportLink: { url, everyPage: false } });
    expect(paid.files.map((file) => file.body)).toEqual(without.files.map((file) => file.body));
    const preview = await renderCodeSite(builder, {
      ...input,
      mode: 'preview',
      reportLink: { url, everyPage: true },
    });
    expect(preview.files.some((file) => file.body.includes('data-orngpages-report'))).toBe(false);
  }, 60_000);
});

/** A render's home page. */
const homePage = (result: { files: readonly { path: string; body: string | Buffer }[] }) =>
  String(result.files.find((file) => file.path === 'index.html')!.body);

describe('the preview’s tab icon (you, 2026-12-07)', () => {
  const render = (siteSettings: typeof FIXTURE_SETTINGS, mode: 'static' | 'preview') =>
    fixtureFiles().then((files) =>
      renderCodeSite(new SiteBuildService(), {
        files,
        siteUrl: 'https://example.test',
        publishedAt: new Date('2026-09-26T00:00:00Z'),
        formEndpoint: '/_forms/contact',
        siteSettings,
        assets: {
          icon: {
            id: 'icon',
            url: 'https://assets.example.test/icon.png',
            alt: '',
            width: 512,
            height: 512,
            variants: [],
          },
        },
        mode,
      }),
    );

  it('links the owner’s icon, so a new one shows before publishing; a publish makes real icon files', async () => {
    const settings = { ...FIXTURE_SETTINGS, favicon: { assetId: 'icon' } };
    expect(homePage(await render(settings, 'preview'))).toContain(
      '<link rel="icon" href="https://assets.example.test/icon.png"/>',
    );
    // A render without the live SEO input (not a publish) keeps the initials, as before.
    expect(homePage(await render(settings, 'static'))).toContain(
      '<link rel="icon" href="data:image/svg+xml,',
    );
  }, 60_000);
});
