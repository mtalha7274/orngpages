import { getSectionDefinition, SECTION_TYPES } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { FIXTURE_SETTINGS } from '@repo/site-components/fixtures';
import { describe, expect, it } from 'vitest';
import type { ProjectEntity } from '../../database/entities';
import {
  addPageEdits,
  addSectionToPage,
  layoutExamples,
  removePageEdits,
  SiteEditError,
  updatePageSettingsEdits,
} from './site-edits';

const MANIFEST = {
  name: 'Test',
  locale: 'en',
  pages: [{ path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true }],
};
const HOME = `import Hero from '../sections/Hero';
import Services from '../sections/Services';

export default function Home() {
  return (
    <>
      <Hero />
      <Services />
    </>
  );
}
`;
const NAVBAR_WITH_MENU = `export default function Navbar() {
  return (
    <header className="navbar">
      <div className="navbar-inner">
        <a href="#top" className="brand">Test</a>
        <nav className="navbar-links">
          <ul>
            <li><a href="/#s-services">Services</a></li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
`;
const NAVBAR_WITHOUT_MENU = `export default function Navbar() {
  return (
    <header className="navbar">
      <div className="navbar-inner">
        <a href="#top" className="brand">Test</a>
      </div>
    </header>
  );
}
`;

const PROJECT = {
  theme: THEME_PRESETS[0]!.theme,
  siteSettings: FIXTURE_SETTINGS,
  seo: {},
} as unknown as ProjectEntity;

function files(navbar = NAVBAR_WITH_MENU): Map<string, string> {
  return new Map([
    ['site.json', JSON.stringify(MANIFEST)],
    ['src/pages/Home.tsx', HOME],
    ['src/sections/Hero.tsx', ''],
    ['src/sections/Services.tsx', ''],
    ['src/sections/Navbar.tsx', navbar],
  ]);
}

describe('site edits (page and section tools, B9.3.9)', () => {
  it('places a new section after the named one, or at the end', () => {
    const after = addSectionToPage(HOME, 'src/sections/Reviews.tsx', 'hero', files());
    expect(after).toContain("import Reviews from '../sections/Reviews';");
    expect(after.indexOf('<Reviews />')).toBeLessThan(after.indexOf('<Services />'));
    const atEnd = addSectionToPage(HOME, 'src/sections/Reviews.tsx', undefined, files());
    expect(atEnd.indexOf('<Reviews />')).toBeGreaterThan(atEnd.indexOf('<Services />'));
    expect(() => addSectionToPage(HOME, 'src/sections/Reviews.tsx', 'nope', files())).toThrow(
      SiteEditError,
    );
  });

  it('imports a section under another name when the page already uses its name (AGENT-QUALITY-PLAN AQ1.5)', () => {
    const about = `export default function About() {\n  return (\n    <>\n      <h1>About</h1>\n    </>\n  );\n}\n`;
    const page = addSectionToPage(about, 'src/sections/About.tsx', undefined, files());
    expect(page).toContain("import AboutSection from '../sections/About';");
    expect(page).toContain('<AboutSection />');
    expect(page).toContain('export default function About()');
    // A later section placed after it finds it by its imported name.
    const next = addSectionToPage(
      page,
      'src/sections/Faq.tsx',
      'about',
      new Map([...files(), ['src/sections/About.tsx', '']]),
    );
    expect(next.indexOf('<Faq />')).toBeGreaterThan(next.indexOf('<AboutSection />'));
  });

  it('adds a page, lists it in site.json and links it in the menu', async () => {
    const result = await addPageEdits(files(), { path: '/services', title: 'Services' });
    expect(result.file).toBe('src/pages/Services.tsx');
    expect(result.linkedInMenu).toBe(true);
    const manifest = result.edits.find(
      (edit) => edit.kind === 'write' && edit.path === 'site.json',
    );
    expect(manifest && 'content' in manifest ? manifest.content : '').toContain('"/services"');
    const navbar = result.edits.find(
      (edit) => edit.kind === 'write' && edit.path === 'src/sections/Navbar.tsx',
    );
    expect(navbar && 'content' in navbar ? navbar.content : '').toContain('href="/services"');
  });

  it('builds a menu when the navbar has none', async () => {
    const result = await addPageEdits(files(NAVBAR_WITHOUT_MENU), {
      path: '/about',
      title: 'About us',
    });
    const navbar = result.edits.find(
      (edit) => edit.kind === 'write' && edit.path === 'src/sections/Navbar.tsx',
    );
    const content = navbar && 'content' in navbar ? navbar.content : '';
    expect(content).toContain('navbar-links');
    expect(content).toContain('navbar-menu');
    expect(content.match(/href="\/about"/g)).toHaveLength(2);
  });

  it('rejects bad addresses and duplicate pages', async () => {
    await expect(addPageEdits(files(), { path: 'Services', title: 'x' })).rejects.toThrow(
      SiteEditError,
    );
    await expect(addPageEdits(files(), { path: '/', title: 'x' })).rejects.toThrow(SiteEditError);
  });

  it('removes a page and its menu link, but never the home page', async () => {
    const added = await addPageEdits(files(), { path: '/services', title: 'Services' });
    const next = files();
    for (const edit of added.edits) {
      if (edit.kind === 'write') {
        next.set(edit.path, edit.content);
      }
    }
    const removed = removePageEdits(next, '/services');
    expect(removed).toContainEqual({ kind: 'delete', path: 'src/pages/Services.tsx' });
    const navbar = removed.find(
      (edit) => edit.kind === 'write' && edit.path === 'src/sections/Navbar.tsx',
    );
    expect(navbar && 'content' in navbar ? navbar.content : '').not.toContain('/services');
    expect(() => removePageEdits(next, '/')).toThrow(SiteEditError);
  });

  it('moves a page to a new address and updates its menu link', () => {
    const withPage = files();
    withPage.set(
      'site.json',
      JSON.stringify({
        ...MANIFEST,
        pages: [
          ...MANIFEST.pages,
          { path: '/services', file: 'src/pages/Services.tsx', title: 'Services', inNav: true },
        ],
      }),
    );
    withPage.set('src/sections/Navbar.tsx', NAVBAR_WITH_MENU.replace('/#s-services', '/services'));
    const edits = updatePageSettingsEdits(withPage, { path: '/services', newPath: '/what-we-do' });
    const all = edits.map((edit) => ('content' in edit ? edit.content : '')).join('\n');
    expect(all).toContain('"/what-we-do"');
    expect(all).toContain('href="/what-we-do"');
    expect(() => updatePageSettingsEdits(withPage, { path: '/', newPath: '/home' })).toThrow(
      SiteEditError,
    );
  });

  it('shows every ready-made layout of a type as code, photo slots included (Q3.2)', async () => {
    const all = await Promise.all(SECTION_TYPES.map((type) => layoutExamples(PROJECT, type)));
    for (const [index, type] of SECTION_TYPES.entries()) {
      expect(all[index]!.map((example) => example.variant)).toEqual(
        Object.keys(getSectionDefinition(type).variants),
      );
    }
    const hero = await layoutExamples(PROJECT, 'hero');
    const editorial = hero.find((example) => example.variant === 'editorial')!;
    expect(editorial.code).toContain('hero-editorial');
    expect(editorial.code).toContain('image-missing');
  });
});
