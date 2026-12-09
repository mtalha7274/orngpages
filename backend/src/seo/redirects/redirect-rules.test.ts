import { describe, expect, it } from 'vitest';
import { liveRedirects } from '../../publishing/render-deployment';
import {
  MAX_SITE_REDIRECTS,
  mergeRedirects,
  pageRenames,
  recordMoves,
  redirectLoops,
  type StoredRedirect,
} from './redirect-rules';

const site = (...pages: [string, string][]) =>
  JSON.stringify({
    name: 'Site',
    pages: pages.map(([path, file]) => ({ path, file, title: 'T' })),
  });

const at = (n: number) => new Date(Date.UTC(2026, 9, 24, 0, 0, n));
const stored = (fromPath: string, toPath: string, n = 0): StoredRedirect => ({
  fromPath,
  toPath,
  reason: 'rename',
  createdAt: at(n),
});

describe('pageRenames', () => {
  it('finds a page that kept its file under a new path', () => {
    expect(
      pageRenames(
        site(['/', 'src/pages/Home.tsx'], ['/services', 'src/pages/Services.tsx']),
        site(['/', 'src/pages/Home.tsx'], ['/pool-cleaning', 'src/pages/Services.tsx']),
      ),
    ).toEqual([{ fromPath: '/services', toPath: '/pool-cleaning' }]);
  });

  it('treats one page out and one in as a rename', () => {
    expect(
      pageRenames(
        site(['/', 'src/pages/Home.tsx'], ['/about', 'src/pages/About.tsx']),
        site(['/', 'src/pages/Home.tsx'], ['/our-team', 'src/pages/OurTeam.tsx']),
      ),
    ).toEqual([{ fromPath: '/about', toPath: '/our-team' }]);
  });

  it('adds nothing for a deleted page, an added page, routes with parameters or bad JSON', () => {
    const before = site(['/', 'src/pages/Home.tsx'], ['/about', 'src/pages/About.tsx']);
    expect(pageRenames(before, site(['/', 'src/pages/Home.tsx']))).toEqual([]);
    expect(pageRenames(site(['/', 'src/pages/Home.tsx']), before)).toEqual([]);
    expect(
      pageRenames(
        site(['/', 'src/pages/Home.tsx'], ['/p/:id', 'src/pages/P.tsx']),
        site(['/', 'src/pages/Home.tsx'], ['/profile/:id', 'src/pages/P.tsx']),
      ),
    ).toEqual([]);
    expect(pageRenames('{', before)).toEqual([]);
    expect(pageRenames(null, before)).toEqual([]);
  });
});

describe('recordMoves', () => {
  it('finds a record whose page moved', () => {
    expect(
      recordMoves(
        { '/shop/blue': 'r1', '/shop/red': 'r2' },
        { '/shop/navy': 'r1', '/shop/red': 'r2' },
      ),
    ).toEqual([{ fromPath: '/shop/blue', toPath: '/shop/navy' }]);
  });

  it('ignores a deleted record and a first render', () => {
    expect(recordMoves({ '/shop/blue': 'r1' }, {})).toEqual([]);
    expect(recordMoves(undefined, { '/shop/blue': 'r1' })).toEqual([]);
  });
});

const add = (fromPath: string, toPath: string) => ({ fromPath, toPath, reason: 'rename' });

describe('mergeRedirects', () => {
  it('collapses chains into one hop', () => {
    const once = mergeRedirects([], [add('/a', '/b')], ['/b'], at(1));
    const twice = mergeRedirects(once, [add('/b', '/c')], ['/c'], at(2));
    expect(twice.map((r) => [r.fromPath, r.toPath])).toEqual([
      ['/a', '/c'],
      ['/b', '/c'],
    ]);
  });

  it('drops a redirect when its old address is a page again (renamed back)', () => {
    const once = mergeRedirects([], [add('/a', '/b')], ['/b'], at(1));
    const back = mergeRedirects(once, [add('/b', '/a')], ['/a'], at(2));
    expect(back.map((r) => [r.fromPath, r.toPath])).toEqual([['/b', '/a']]);
  });

  it('drops self-redirects and keeps only the newest', () => {
    expect(mergeRedirects([], [add('/a', '/a')], [])).toEqual([]);
    const many = Array.from({ length: MAX_SITE_REDIRECTS + 5 }, (_, n) =>
      stored(`/old-${n}`, '/', n),
    );
    const kept = mergeRedirects(many, [], ['/']);
    expect(kept).toHaveLength(MAX_SITE_REDIRECTS);
    expect(kept[0]!.fromPath).toBe('/old-5');
  });
});

describe('redirectLoops', () => {
  it('refuses a loop and allows a plain redirect', () => {
    expect(redirectLoops([stored('/b', '/a')], { fromPath: '/a', toPath: '/b' })).toBe(true);
    expect(redirectLoops([], { fromPath: '/a', toPath: '/a' })).toBe(true);
    expect(redirectLoops([stored('/b', '/c')], { fromPath: '/a', toPath: '/b' })).toBe(false);
  });
});

describe('liveRedirects', () => {
  it('ships only redirects away from missing pages to pages the render has', () => {
    const files = ['index.html', 'pool-cleaning/index.html'];
    expect(
      liveRedirects(
        [
          { fromPath: '/services', toPath: '/pool-cleaning' },
          { fromPath: '/pool-cleaning', toPath: '/' },
          { fromPath: '/x', toPath: '/never-published' },
        ],
        files,
      ),
    ).toEqual([{ fromPath: '/services', toPath: '/pool-cleaning' }]);
  });

  it('lets an app shell answer the target', () => {
    expect(
      liveRedirects([{ fromPath: '/x', toPath: '/profile/1' }], ['index.html', 'app-shell.html']),
    ).toHaveLength(1);
  });
});
