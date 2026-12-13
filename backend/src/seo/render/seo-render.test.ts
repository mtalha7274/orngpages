import type { SiteManifest, Theme } from '@repo/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { renderFavicons } from './favicons';
import { iconSourceUrl } from './live-seo-input';
import {
  firstContentImage,
  ogLocale,
  robotsTxt,
  searchSettingsOf,
  verificationMeta,
} from './search-files';
import { breadcrumbJsonLd, businessSchemaType, siteJsonLd } from './structured-data';

const settings = { businessName: 'Crystal Clear', phone: '+441130000000', socials: {} };
const site = 'https://crystalclear.co.uk';

describe('businessSchemaType', () => {
  it.each([
    ['pool-spa', 'HomeAndConstructionBusiness'],
    ['hair salon', 'HairSalon'],
    ['Italian restaurant', 'Restaurant'],
    ['restaurant-cafe', 'Restaurant'],
    ['coffee shop', 'CafeOrCoffeeShop'],
    ['bakery', 'Bakery'],
    ['electrician', 'Electrician'],
    ['womenswear boutique', 'ClothingStore'],
    ['soy candle shop', 'Store'],
    ['beauty-spa', 'BeautySalon'],
    ['', 'LocalBusiness'],
    [null, 'LocalBusiness'],
  ])('%s is %s', (type, expected) => {
    expect(businessSchemaType(type)).toBe(expected);
  });
});

describe('siteJsonLd', () => {
  it('types the business and names the site', () => {
    const data = JSON.parse(
      siteJsonLd({
        settings,
        siteUrl: site,
        assets: {},
        siteName: 'Crystal Clear',
        businessType: 'pool-spa',
      }),
    ) as { '@graph': Record<string, unknown>[] };
    expect(data['@graph'].map((node) => node['@type'])).toEqual([
      'WebSite',
      'HomeAndConstructionBusiness',
    ]);
    expect(data['@graph'][1]!.telephone).toBe('+441130000000');
  });

  it('marks an app as an organisation, not a local business', () => {
    const data = JSON.parse(
      siteJsonLd({ settings, siteUrl: site, assets: {}, siteName: 'Spark', kind: 'app' }),
    ) as { '@graph': Record<string, unknown>[] };
    expect(data['@graph'].map((node) => node['@type'])).toEqual(['WebSite', 'Organization']);
    expect(data['@graph'][1]!.telephone).toBeUndefined();
  });
});

describe('breadcrumbJsonLd', () => {
  const manifest = {
    name: 'Crystal Clear',
    locale: 'en',
    pages: [
      { path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true },
      { path: '/services', file: 'src/pages/Services.tsx', title: 'Services', inNav: true },
      { path: '/services/pools', file: 'src/pages/Pools.tsx', title: 'Pool cleaning', inNav: true },
    ],
  } as SiteManifest;

  it('lists home, the parent and the page for a nested page', () => {
    const data = JSON.parse(breadcrumbJsonLd(manifest, manifest.pages[2]!, site)!) as {
      itemListElement: { name: string; item: string }[];
    };
    expect(data.itemListElement.map((item) => item.item)).toEqual([
      `${site}/`,
      `${site}/services`,
      `${site}/services/pools`,
    ]);
  });

  it('adds nothing for a top-level page', () => {
    expect(breadcrumbJsonLd(manifest, manifest.pages[1]!, site)).toBeUndefined();
  });
});

describe('robots and tags', () => {
  it('allows all by default, blocks training bots when asked, and everything when hidden', () => {
    expect(robotsTxt(site, searchSettingsOf({}))).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`,
    );
    const training = robotsTxt(site, searchSettingsOf({ blockAiTraining: true }));
    expect(training).toContain('User-agent: GPTBot\nUser-agent: ClaudeBot');
    expect(training).not.toContain('OAI-SearchBot');
    expect(robotsTxt(site, searchSettingsOf({ hidden: true }))).toBe(
      'User-agent: *\nDisallow: /\n',
    );
  });

  it('writes only allowlisted verification tags', () => {
    expect(verificationMeta(searchSettingsOf({ verification: { google: 'abc-123_X' } }))).toBe(
      '<meta name="google-site-verification" content="abc-123_X"/>',
    );
    // An unknown site or a bad value falls back to the defaults (nothing).
    expect(verificationMeta(searchSettingsOf({ verification: { google: '"><script>' } }))).toBe('');
  });

  it('finds the first content photo, not the logo or an icon', () => {
    const html =
      '<header><img src="https://cdn.example/logo.png"/></header><main><img src="https://cdn.example/icon.svg" width="24"/><img src="/_assets/hero.webp" width="1200"/></main>';
    expect(firstContentImage(html, site)).toBe(`${site}/_assets/hero.webp`);
    expect(
      firstContentImage('<main><img src="data:image/png;base64,x"/></main>', site),
    ).toBeUndefined();
  });

  it('formats og:locale only with a region', () => {
    expect(ogLocale('en-gb')).toBe('en_GB');
    expect(ogLocale('en')).toBeUndefined();
  });
});

describe('renderFavicons', () => {
  const theme = { colors: { primary: '#0e7490', primaryForeground: '#ffffff' } } as Theme;

  it('draws the initials into real icon files', async () => {
    const icons = await renderFavicons({ name: 'Crystal Clear', theme, allowedPrefixes: [] });
    expect(icons.files.map((file) => file.path)).toEqual([
      'favicon.svg',
      'favicon.ico',
      'apple-touch-icon.png',
    ]);
    const touch = icons.files.find((file) => file.path === 'apple-touch-icon.png')!.body as Buffer;
    expect(await sharp(touch).metadata()).toMatchObject({ width: 180, height: 180 });
    const ico = icons.files.find((file) => file.path === 'favicon.ico')!.body as Buffer;
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(icons.links).toMatch(/href="\/favicon\.ico\?v=[0-9a-f]{10}"/);
  });

  it('never fetches a logo from a host outside the allowed list', async () => {
    const icons = await renderFavicons({
      name: 'Crystal Clear',
      theme,
      logoUrl: 'http://169.254.169.254/latest/meta-data',
      allowedPrefixes: ['https://assets.example/'],
    });
    expect(icons.links).toContain('favicon.svg');
  });
});

/** A ready image of the project, as a deployment's snapshot holds it. */
const asset = (id: string) => ({
  id,
  url: `https://assets.example/${id}.png`,
  alt: '',
  width: 512,
  height: 512,
  variants: [],
});

describe('the browser tab icon (site settings favicon)', () => {
  const snapshot = (siteSettings: Record<string, unknown>) =>
    ({
      siteSettings: { businessName: 'Pool Pros', socials: {}, ...siteSettings },
      assets: { icon: asset('icon'), logo: asset('logo') },
    }) as never;

  it("uses the owner's own icon first, then the logo, else none (the initials)", () => {
    expect(
      iconSourceUrl(snapshot({ favicon: { assetId: 'icon' }, logo: { assetId: 'logo' } })),
    ).toBe('https://assets.example/icon.png');
    expect(iconSourceUrl(snapshot({ logo: { assetId: 'logo' } }))).toBe(
      'https://assets.example/logo.png',
    );
    expect(iconSourceUrl(snapshot({}))).toBeUndefined();
  });
});
