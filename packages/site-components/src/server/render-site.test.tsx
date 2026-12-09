// @vitest-environment node
import { gzipSync } from 'node:zlib';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { DEMO_PAGE_SECTIONS, FIXTURE_ASSETS, FIXTURE_SETTINGS } from '../fixtures';
import { RUNTIME_SCRIPT } from '../runtime/script.generated';
import { SITE_CSS } from '../styles/site-css.generated';
import { cspHash, renderSiteToHtml, type SiteSnapshot } from './render-site';

const snapshot: SiteSnapshot = {
  theme: THEME_PRESETS[0]!.theme,
  siteSettings: FIXTURE_SETTINGS,
  seo: {},
  sections: DEMO_PAGE_SECTIONS,
  assets: FIXTURE_ASSETS,
};
const options = {
  siteUrl: 'https://crystal-clear-pools.ourdomain.com/',
  publishedAt: new Date('2026-09-14T12:00:00Z'),
};

const render = () => renderSiteToHtml(snapshot, options);
const file = (path: string) => render().files.find((entry) => entry.path === path)!;

describe('renderSiteToHtml', () => {
  it('produces the page, error pages, robots.txt and sitemap', () => {
    expect(render().files.map(({ path, contentType }) => [path, contentType])).toEqual([
      ['index.html', 'text/html; charset=utf-8'],
      ['404.html', 'text/html; charset=utf-8'],
      ['thank-you.html', 'text/html; charset=utf-8'],
      ['robots.txt', 'text/plain; charset=utf-8'],
      ['sitemap.xml', 'application/xml; charset=utf-8'],
    ]);
    expect(file('robots.txt').body).toContain(
      'Sitemap: https://crystal-clear-pools.ourdomain.com/sitemap.xml',
    );
    expect(file('sitemap.xml').body).toContain('<lastmod>2026-09-14</lastmod>');
  });

  it('renders a complete document head for SEO and sharing', () => {
    const html = file('index.html').body;
    expect(html.startsWith('<!doctype html><html lang="en"><head>')).toBe(true);
    expect(html).toContain('<title>Crystal Clear Pools | Sparkling pools, zero hassle</title>');
    expect(html).toContain('<meta name="description" content="Sparkling pools, zero hassle"/>');
    expect(html).toContain(
      '<link rel="canonical" href="https://crystal-clear-pools.ourdomain.com/"/>',
    );
    expect(html).toContain('<meta property="og:title"');
    expect(html).toContain('<meta name="theme-color" content="#0369a1"/>');
    expect(html).toContain(
      'href="https://fonts.googleapis.com/css2?family=Outfit:wght@600;700&amp;family=Inter:wght@400;600&amp;display=swap"',
    );
    expect(html).toMatch(/<link rel="icon" href="data:image\/svg\+xml,/);
    expect(html).toMatch(
      /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^"]+" media="print" data-deferred-style=""\/>/,
    );
    expect(html).toContain('<noscript><link rel="stylesheet" href="https://fonts.googleapis.com');
    expect(html.match(/<head>/g)).toHaveLength(1);
  });

  it('inlines the site CSS and theme in <head> and the runtime at the end of <body>', () => {
    const html = file('index.html').body;
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain(SITE_CSS);
    expect(head).toContain(':root{--c-primary:#0369a1;');
    expect(html).not.toContain('data-theme-style');
    expect(html.endsWith(`<script>${RUNTIME_SCRIPT}</script></body></html>`)).toBe(true);
  });

  it('describes the business with LocalBusiness JSON-LD', () => {
    const html = file('index.html').body;
    const json = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)?.[1];
    expect(JSON.parse(json!)).toMatchObject({
      '@type': 'LocalBusiness',
      name: 'Crystal Clear Pools',
      telephone: '(512) 555-0100',
      address: { addressLocality: 'Austin', postalCode: '78703' },
      sameAs: expect.arrayContaining(['https://instagram.com/crystalclearpools']),
      openingHoursSpecification: expect.arrayContaining([
        expect.objectContaining({
          dayOfWeek: 'https://schema.org/Saturday',
          opens: '09:00',
          closes: '14:30',
        }),
      ]),
    });
  });

  it('keeps one <h1> on every page and marks error pages noindex', () => {
    const h1Counts = ['index.html', '404.html', 'thank-you.html'].map(
      (path) => file(path).body.match(/<h1[ >]/g)?.length,
    );
    expect(h1Counts).toEqual([1, 1, 1]);
    expect(file('404.html').body).toContain('<meta name="robots" content="noindex"/>');
    expect(file('thank-you.html').body).toContain('<h1>Message sent</h1>');
  });

  it('returns CSP hashes that match the inline script and style', () => {
    const { cspHashes } = render();
    expect(cspHashes.scripts).toEqual([cspHash(RUNTIME_SCRIPT)]);
    expect(cspHashes.styles[0]).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
  });

  it('is deterministic', () => {
    expect(render()).toEqual(render());
  });

  it('escapes business details in markup', () => {
    const html = renderSiteToHtml(
      { ...snapshot, siteSettings: { ...FIXTURE_SETTINGS, businessName: 'Pools & "Spas"' } },
      options,
    ).files[0]!.body;
    expect(html).toContain(
      '<title>Pools &amp; &quot;Spas&quot; | Sparkling pools, zero hassle</title>',
    );
  });

  it('keeps the demo page within the 60 KB gzip budget (HTML + inline CSS)', () => {
    expect(gzipSync(file('index.html').body).length).toBeLessThanOrEqual(60 * 1024);
  });
});
