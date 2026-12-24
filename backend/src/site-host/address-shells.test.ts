import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { type SiteManifest, SitePageSchema } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../code/build/site-build.service';
import { sectionsToCode } from '../code/convert/sections-to-code';
import { renderCodeSite } from '../code/publish/render-code-site';
import { syncScaffold } from '../code/scaffold';
import { addressShell, fillShell } from './address-shells';

const CARD = {
  path: '/c/:slug',
  render: 'app',
  file: 'src/pages/Card.tsx',
  title: 'A card',
  description: 'Someone made this card.',
  ogImage: 'https://files.example/public/cards/:slug.jpg',
};

async function render(pages: object[]) {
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
  const manifest = JSON.parse(files.get('site.json')!) as SiteManifest;
  files.set('site.json', JSON.stringify({ ...manifest, pages: [...manifest.pages, ...pages] }));
  for (const name of ['Card', 'Edit'])
    files.set(
      `src/pages/${name}.tsx`,
      `import { useRouteParams } from '@orngpages/site-kit';\nexport default function ${name}() {\n  return <p>{useRouteParams().slug}</p>;\n}\n`,
    );
  syncScaffold(files);
  const { files: rendered } = await renderCodeSite(new SiteBuildService(), {
    files,
    siteUrl: 'https://cards.test',
    publishedAt: new Date('2026-12-24T00:00:00Z'),
    formEndpoint: '/_forms/contact',
    siteSettings: FIXTURE_SETTINGS,
    assets: FIXTURE_ASSETS,
  });
  return new Map(rendered.map((file) => [file.path, file.body]));
}

const meta = (html: string, name: string) =>
  new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(html)?.[1];

describe('a share image per address', () => {
  it('fills the address into the head of the page it belongs to', async () => {
    const files = await render([
      CARD,
      { path: '/edit/:slug', render: 'app', file: 'src/pages/Edit.tsx', title: 'Edit' },
    ]);
    const shell = addressShell(files.keys(), '/c/8e8339')!;
    expect(shell).toEqual({ file: 'app-shell/c/:slug.html', params: { slug: '8e8339' } });
    const html = fillShell(files.get(shell.file)!, shell.params);
    expect(meta(html, 'og:image')).toBe('https://files.example/public/cards/8e8339.jpg');
    expect(meta(html, 'og:url')).toBe('https://cards.test/c/8e8339');
    expect(meta(html, 'og:title')).toBe('A card');
    expect(meta(html, 'og:description')).toBe('Someone made this card.');
    expect(meta(html, 'twitter:card')).toBe('summary_large_image');
    expect(meta(html, 'robots')).toBe('noindex');
    expect(html).not.toContain('__orngpages_');
    // The page's own data keeps the pattern: the app finds its route by it.
    expect(html).toContain('"path":"/c/:slug"');

    expect(addressShell(files.keys(), '/edit/8e8339')?.file).toBe('app-shell/edit/:slug.html');
    expect(addressShell(files.keys(), '/nowhere')).toBeNull();
    expect(addressShell(files.keys(), '/c/a/b')).toBeNull();
    expect(files.has('app-shell.html')).toBe(true);
  }, 60_000);

  it('changes nothing for a site whose share images are the same everywhere', async () => {
    const files = await render([{ ...CARD, ogImage: 'https://files.example/one.jpg' }]);
    expect([...files.keys()].filter((path) => path.startsWith('app-shell'))).toEqual([
      'app-shell.html',
    ]);
  }, 60_000);

  it('never writes anything but a plain name into the page', () => {
    const files = ['app-shell/c/:slug.html'];
    for (const value of [
      '%22%3E%3Cscript%3E',
      '"><script>',
      '..',
      'a.b',
      'a%2Fb',
      '',
      'x'.repeat(129),
    ])
      expect(addressShell(files, `/c/${value}`)).toBeNull();
    expect(addressShell(files, '/c/Talha_ashraf-1')).not.toBeNull();
  });

  it("refuses a share image with a parameter the address doesn't have", () => {
    expect(SitePageSchema.safeParse(CARD).success).toBe(true);
    const wrong = SitePageSchema.safeParse({ ...CARD, ogImage: 'https://files.example/:id.jpg' });
    expect(wrong.error?.issues[0]?.message).toContain(':id');
    // A page without parameters may have a colon in its image's address.
    const fixed = { path: '/about', file: 'src/pages/About.tsx', title: 'About' };
    expect(
      SitePageSchema.safeParse({ ...fixed, ogImage: 'https://files.example/:id.jpg' }).success,
    ).toBe(true);
  });
});
