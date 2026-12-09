import { describe, expect, it } from 'vitest';
import { Prerenderer } from './prerender';

const VENDOR = `globalThis.__ORNGPAGES_VENDOR__ = { renderSitePage: (site, options) => '<p>' + options.path + '</p>' };`;

describe('Prerenderer', () => {
  it('serves renders that arrive while it is still starting up', async () => {
    // A slow vendor load leaves a window where a second render used to find the isolate without its vendor
    // script ("Cannot read properties of null (reading 'run')").
    const prerenderer = new Prerenderer(
      () => new Promise((resolve) => setTimeout(() => resolve(VENDOR), 50)),
    );
    const manifest = { pages: [{ path: '/', title: 'Home' }] } as never;
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        prerenderer.render('globalThis.__ORNGPAGES_SITE__ = {};', manifest, {
          mode: 'static',
          year: 2026,
        }),
      ),
    );
    for (const result of results) {
      expect(result).toEqual({ ok: true, pages: { '/': '<p>/</p>' } });
    }
  });
});
