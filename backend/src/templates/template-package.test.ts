import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../code/build/site-build.service';
import { findTemplateDirs, readTemplateDir } from './template-files';
import { checkTemplatePackage } from './template-package';

const builder = new SiteBuildService();
const FIXTURE = readTemplateDir(join(__dirname, '../../test/fixtures/template'));
/**
 * Set to a folder of unzipped templates (or one template) to run the upload checks on them before uploading, e.g.
 * `TEMPLATES_DIR=../../orngpages-templates`. With `TEMPLATE_SHOTS_DIR` also set, saves desktop and phone screenshots
 * of every page and fails on sideways scrolling.
 */
const TEMPLATES_DIR = process.env.TEMPLATES_DIR;
const SHOTS_DIR = process.env.TEMPLATE_SHOTS_DIR;

const issuesOf = async (files: Record<string, string>) => {
  const result = await checkTemplatePackage(builder, files);
  return result.ok ? [] : result.issues;
};

describe('checkTemplatePackage', () => {
  it(
    'accepts a good template, also inside one folder with zip junk',
    { timeout: 60_000 },
    async () => {
      expect(await issuesOf(FIXTURE)).toEqual([]);
      const wrapped = Object.fromEntries(
        Object.entries(FIXTURE).map(([path, content]) => [`pool-care/${path}`, content]),
      );
      expect(
        await issuesOf({
          ...wrapped,
          '__MACOSX/pool-care/._site.json': 'x',
          'pool-care/.DS_Store': 'x',
        }),
      ).toEqual([]);
    },
  );

  it('refuses files a site cannot have and a missing template.json', async () => {
    const { 'template.json': _meta, ...rest } = FIXTURE;
    expect(await issuesOf(rest)).toEqual(['template.json is missing.']);
    const issues = await issuesOf({
      ...FIXTURE,
      '../evil.tsx': 'x',
      'package.json': '{}',
      'logo.png': 'x',
    });
    expect(issues.join(' ')).toMatch(/\.\.\/evil\.tsx, package\.json, logo\.png/);
  });

  it('names what to fix in the design', { timeout: 60_000 }, async () => {
    const hero = FIXTURE['src/sections/Hero.tsx']!;
    const issues = await issuesOf({
      ...FIXTURE,
      'src/sections/Hero.tsx': hero
        .replace('data-section-id="hero"', '')
        .replace(/https:\/\/images\.pexels\.com\/[^"]+/, 'https://example.com/a.jpg'),
      'src/sections/About.tsx': FIXTURE['src/sections/About.tsx']!.replace(
        '<h2>',
        '<h2>Bluewave Pool Care ',
      ),
    });
    expect(issues).toEqual([
      'src/sections/About.tsx spells out "Bluewave Pool Care"; read it with useSite() so the owner\'s name replaces it.',
      'src/sections/Hero.tsx: the section\'s root element needs data-section-id="hero".',
    ]);
    const images = await issuesOf({
      ...FIXTURE,
      'src/sections/Hero.tsx': hero.replace(
        /https:\/\/images\.pexels\.com\/[^"]+/,
        'https://example.com/a.jpg',
      ),
    });
    expect(images).toEqual([
      "Page /: image https://example.com/a.jpg isn't a Pexels photo (https://images.pexels.com/photos/…).",
    ]);
  });
});

describe.runIf(TEMPLATES_DIR)('templates in TEMPLATES_DIR', () => {
  it.each(findTemplateDirs(TEMPLATES_DIR ?? '.').map((dir) => [dir]))(
    '%s',
    { timeout: 90_000 },
    async (dir) => {
      const result = await checkTemplatePackage(builder, readTemplateDir(dir));
      expect(result.ok ? [] : result.issues).toEqual([]);
      await (result.ok && SHOTS_DIR
        ? screenshot(result.template.meta.slug, result.build)
        : Promise.resolve());
    },
  );
});

async function screenshot(
  slug: string,
  build: Awaited<ReturnType<SiteBuildService['build']>>,
): Promise<void> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const dir = join(SHOTS_DIR!, slug);
    mkdirSync(dir, { recursive: true });
    for (const [path, body] of Object.entries(build.pages)) {
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${build.fontsUrl}"><style>${build.css}</style></head><body>${body}</body></html>`;
      const name = path === '/' ? 'home' : path.slice(1).replaceAll('/', '-');
      writeFileSync(join(dir, `${name}.html`), html);
      for (const [label, viewport] of [
        ['desktop', { width: 1280, height: 900 }],
        ['mobile', { width: 390, height: 844 }],
      ] as const) {
        // eslint-disable-next-line no-await-in-loop
        const page = await browser.newPage({ viewport });
        // eslint-disable-next-line no-await-in-loop
        await page.setContent(html, { waitUntil: 'networkidle', timeout: 30_000 });
        // eslint-disable-next-line no-await-in-loop -- runs in the page (the backend has no DOM types)
        const width = await page.evaluate<number>('document.documentElement.scrollWidth');
        expect(width, `${slug} ${path} scrolls sideways at ${label} width`).toBeLessThanOrEqual(
          viewport.width,
        );
        // eslint-disable-next-line no-await-in-loop
        await page.screenshot({ path: join(dir, `${name}-${label}.png`), fullPage: true });
        // eslint-disable-next-line no-await-in-loop
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}
