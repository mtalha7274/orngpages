import type { SiteManifest } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { searchSettingsOf } from '../render/search-files';
import { runSeoChecks, type SeoCheckInput } from '.';

const words = (count: number) => Array.from({ length: count }, () => 'pool').join(' ');

function input(overrides: Partial<SeoCheckInput> = {}): SeoCheckInput {
  const manifest = {
    name: 'Crystal Clear',
    locale: 'en',
    pages: [
      {
        path: '/',
        file: 'src/pages/Home.tsx',
        title: 'Pool cleaning in Leeds | Crystal Clear',
        description: 'Weekly pool cleaning across Leeds.',
        ogImage: 'https://cdn.example/pool.jpg',
        inNav: true,
      },
      {
        path: '/services',
        file: 'src/pages/Services.tsx',
        title: 'Services | Crystal Clear',
        description: 'Cleaning, repairs and openings.',
        inNav: true,
      },
    ],
  } as SiteManifest;
  return {
    manifest,
    pages: {
      '/': `<h1>Crystal Clear</h1><p>${words(150)}</p><footer>0113 496 0000</footer>`,
      '/services': '<h1>Services</h1><img src="https://cdn.example/a.jpg" alt="A clean pool"/>',
    },
    files: new Map(),
    settings: {
      businessName: 'Crystal Clear',
      phone: '+44 113 496 0000',
      serviceArea: 'Leeds',
      hours: [{ day: 'mon', open: '09:00', close: '17:00', closed: false }],
      socials: {},
    },
    search: searchSettingsOf({}),
    published: true,
    brokenLinks: [],
    ...overrides,
  };
}

const ids = (overrides: Partial<SeoCheckInput> = {}) =>
  runSeoChecks(input(overrides)).map((f) => f.id);

describe('runSeoChecks', () => {
  it('finds nothing on a well-set-up site', () => {
    expect(ids()).toEqual([]);
  });

  it('puts a hidden site first', () => {
    const findings = runSeoChecks(
      input({
        search: searchSettingsOf({ hidden: true }),
        brokenLinks: [{ path: '/old', hits: 3 }],
      }),
    );
    expect(findings[0]).toMatchObject({
      id: 'hidden',
      impact: 'high',
      fix: { kind: 'show-in-search' },
    });
    expect(findings.map((f) => f.id)).toContain('broken:/old');
  });

  it('flags missing descriptions, duplicate titles, headings and alt text', () => {
    const base = input();
    const pages = base.manifest.pages.map((page) => ({
      ...page,
      title: 'Crystal Clear',
      description: undefined,
    }));
    const found = ids({
      manifest: { ...base.manifest, pages },
      pages: {
        '/': `<h1>A</h1><h1>B</h1><p>${words(150)}</p>0113 496 0000`,
        '/services': '<img src="x.jpg">',
      },
    });
    expect(found).toEqual(
      expect.arrayContaining([
        'description-missing:/,/services',
        'title-duplicate:crystal clear',
        'h1-many:/',
        'h1-missing:/services',
        'alt-missing:/services',
      ]),
    );
  });

  it('asks a local business for its facts, but not an app', () => {
    const settings = { businessName: 'Spark', socials: {} };
    expect(ids({ settings })).toEqual(
      expect.arrayContaining(['phone-missing', 'area-missing', 'hours-missing']),
    );
    expect(ids({ settings, kind: 'app' })).not.toContain('phone-missing');
  });

  it('leaves signed-in pages out', () => {
    const base = input();
    const pages = [
      ...base.manifest.pages,
      {
        path: '/account',
        file: 'src/pages/Account.tsx',
        title: 'Account',
        render: 'app' as const,
        access: 'signed-in' as const,
        inNav: false,
      },
    ];
    expect(
      ids({ manifest: { ...base.manifest, pages } }).some((id) => id.includes('/account')),
    ).toBe(false);
  });
});
