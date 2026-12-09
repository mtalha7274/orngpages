import { afterAll, describe, expect, it } from 'vitest';
import { browserRan } from '../../../test/require-browser';
import type { SiteBuild } from './site-build.service';
import { pageExists, SiteScreenshotService } from './site-screenshots';

const service = new SiteScreenshotService();

function build(pages: Record<string, string>): SiteBuild {
  return {
    ok: true,
    diagnostics: [],
    warnings: [],
    manifest: null,
    theme: null,
    app: null,
    accessReport: null,
    js: '',
    css: '.navbar-menu > div { display: none } .navbar-menu[open] > div { display: block }',
    fontsUrl: 'data:text/css,',
    pages,
    formKeys: [],
  };
}

const GOOD = `<header><a href="/">Home</a><details class="navbar-menu"><summary>Menu</summary><div><a href="/about">About</a><a href="/">Home</a></div></details></header>
<main><section data-section-id="hero"><h1>Pools</h1></section>
<section data-section-id="contact"><form method="post" action="http://localhost:9/forms"><label for="n">Name</label><input id="n" name="name" required style="width:100%"><button type="submit">Send</button></form></section></main>`;

const BAD = `<header><a href="/" style="display:none">Home</a><a href="/missing" style="display:none">Gone</a></header>
<main><section data-section-id="gallery"><div style="width:900px">Too wide</div></section>
<section data-section-id="contact"><form method="post" action="/forms"><input name="email" required><button type="submit" disabled>Send</button></form></section></main>`;

// PRODUCT-REVIEW §2.5. Needs Playwright's Chromium (`pnpm exec playwright install chromium`); skipped without it locally,
// failed without it in CI (BQ11.9).
// The 2026-10-18 benchmark's restaurant: a form in a card in a padded panel, its fields side by side, and a headline that
// can't wrap inside a section that hides its overflow. The fields may shrink (`min-width:0`): Linux draws a date field
// wider than macOS, and the page itself overflowing would hide the cut-off headline (CI, 2026-10-27).
const SQUEEZED = `<header><a href="/">Home</a></header>
<main><section data-section-id="hero" style="overflow:hidden"><h1 style="font-size:64px;white-space:nowrap">Brooklyn's table</h1></section>
<section data-section-id="booking"><div style="padding:48px"><div style="padding:40px"><form method="post" action="http://localhost:9/forms" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
<input type="date" name="date" aria-label="Date" style="min-width:0"><input name="time" aria-label="Time" style="min-width:0"><button type="submit">Book</button></form></div></div></section></main>`;

describe('SiteScreenshotService.inspect', () => {
  afterAll(() => service.onApplicationShutdown());

  it('passes a page that fits, opens its menu, links to real pages and sends its form', async () => {
    const checks = await service.inspect(build({ '/': GOOD, '/about': GOOD }), ['/']);
    if (!browserRan(checks, 'SiteScreenshotService.inspect')) return;
    expect(checks).toHaveLength(1);
    expect(checks[0]!.problems.filter((problem) => !problem.startsWith('Accessibility'))).toEqual(
      [],
    );
    expect(checks[0]!.desktop.length).toBeGreaterThan(0);
  }, 60_000);

  it('finds the overflow, the hidden menu, the broken link and the form that sends nothing', async () => {
    const checks = await service.inspect(build({ '/': BAD }), ['/']);
    if (!browserRan(checks, 'SiteScreenshotService.inspect')) return;
    const text = checks[0]!.problems.join('\n');
    expect(text).toContain('wider than the 390 px screen: the cause is in the "gallery" section');
    expect(text).toContain("menu can't be opened");
    expect(text).toContain('/missing');
    expect(text).toContain('The form in "contact" sends nothing');
    expect(text).toContain('Accessibility');
  }, 60_000);

  it('finds form fields squeezed on a phone and a tablet, and a headline cut off at the edge', async () => {
    const checks = await service.inspect(build({ '/': SQUEEZED }), ['/']);
    if (!browserRan(checks, 'SiteScreenshotService.inspect')) return;
    const text = checks[0]!.problems.join('\n');
    expect(text).toMatch(/Form fields in "booking" are only \d+ px wide on a 390 px screen/);
    expect(text).toContain(`"Brooklyn's table" in "hero" runs past the edge`);
  }, 60_000);
});

describe('pageExists', () => {
  it("counts a record's page as a page, and nothing else under it", () => {
    const known = new Set(['/', '/shop', '/shop/:slug']);
    expect(pageExists('/shop/sample-products-1', known)).toBe(true);
    expect(pageExists('/shop', known)).toBe(true);
    expect(pageExists('/shop/candles/extra', known)).toBe(false);
    expect(pageExists('/blog/first', known)).toBe(false);
  });
});
