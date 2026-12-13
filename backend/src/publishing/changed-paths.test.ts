import { describe, expect, it } from 'vitest';
import { changedIconPaths, changedPagePaths } from './deployments.service';

type Manifest = Parameters<typeof changedPagePaths>[1];

const manifest = (files: Record<string, string>): Manifest =>
  ({
    files: Object.entries(files).map(([path, hash]) => ({ path, contentType: 'text/plain', hash })),
  }) as Manifest;

/** 2026-12-13: a re-render purges the icon files it changed, not only pages. */
describe('changed paths after a re-render', () => {
  const before = manifest({
    'index.html': 'a',
    'favicon.ico': 'i1',
    'favicon.svg': 's1',
    'apple-touch-icon.png': 't1',
  });

  it('lists the icon files a new tab icon changed, and one that is gone', () => {
    const after = manifest({
      'index.html': 'b',
      'favicon.ico': 'i2',
      'apple-touch-icon.png': 't2',
    });
    expect(changedIconPaths(before, after)).toEqual([
      '/favicon.ico',
      '/favicon.svg',
      '/apple-touch-icon.png',
    ]);
    expect(changedPagePaths(before, after)).toEqual(['/']);
  });

  it('lists none when the icon stayed the same', () => {
    const after = manifest({
      'index.html': 'b',
      'favicon.ico': 'i1',
      'favicon.svg': 's1',
      'apple-touch-icon.png': 't1',
    });
    expect(changedIconPaths(before, after)).toEqual([]);
  });
});
