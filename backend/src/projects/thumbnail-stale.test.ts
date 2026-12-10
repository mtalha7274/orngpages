import { describe, expect, it } from 'vitest';
import { thumbnailStale } from './projects.service';

const url = (version: number) =>
  `http://assets.example.com/assets/p/_site/thumbnail-${version}.webp`;

describe('thumbnailStale', () => {
  it('wants a thumbnail when there is none', () => {
    expect(thumbnailStale({ thumbnailUrl: null, contentVersion: 3 })).toBe(true);
  });

  it('wants a new one once the site changed since it was taken', () => {
    expect(thumbnailStale({ thumbnailUrl: url(1), contentVersion: 5 })).toBe(true);
    expect(thumbnailStale({ thumbnailUrl: url(15), contentVersion: 5 })).toBe(true);
  });

  it('keeps a thumbnail of the current version', () => {
    expect(thumbnailStale({ thumbnailUrl: url(5), contentVersion: 5 })).toBe(false);
  });
});
