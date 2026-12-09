import { describe, expect, it } from 'vitest';
import { buildTreeView, contentHash, etagMatches, treeEtag } from './code-tree-view';

const saved = new Map([
  ['README.md', '# Mine\n'],
  ['site.json', '{}'],
  ['package.json', 'old scaffold'],
  ['src/styles.css', '@import "tailwindcss";\n'],
  ['src/pages/Home.tsx', 'home'],
  ['src/components/.gitkeep', ''],
]);

const exported = new Map<string, string | Uint8Array>([
  ['README.md', '# How to run\n'],
  ['docs/README.md', '# Mine\n'],
  ['site.json', '{}'],
  ['package.json', 'fresh scaffold'],
  ['src/styles.css', '@import "./orngpages/tailwind.css";\n'],
  ['src/pages/Home.tsx', 'home'],
  ['src/orngpages/theme.css', ':root{}'],
  ['orngpages/site-kit/index.js', 'kit'],
  ['public/images/a-hero.webp', new TextEncoder().encode('assets/p/a/hero.webp')],
]);

describe('the Code view tree (CE1.4, CE1.21)', () => {
  const view = buildTreeView(saved, exported, {
    pageFiles: ['src/pages/Home.tsx'],
    imageUrl: (data) => `https://cdn/${new TextDecoder().decode(data)}`,
  });
  const entry = (path: string) => view.entries.find((item) => item.path === path);

  it('lists what the download holds, without contents', () => {
    expect(view.entries.map((item) => item.path)).toEqual([
      'README.md',
      'orngpages/site-kit/index.js',
      'package.json',
      'public/images/a-hero.webp',
      'site.json',
      'src/components/.gitkeep',
      'src/orngpages/theme.css',
      'src/pages/Home.tsx',
      'src/styles.css',
    ]);
    expect(view.entries.every((item) => !('content' in item))).toBe(true);
    expect(entry('src/pages/Home.tsx')).toMatchObject({
      size: 4,
      hash: contentHash('home'),
      protected: true,
      page: true,
    });
  });

  it("keeps the owner's files as saved and marks what the export makes", () => {
    expect(entry('README.md')).toMatchObject({ exportPath: 'docs/README.md' });
    expect(entry('README.md')?.generated).toBeUndefined();
    expect(view.contents.get('README.md')).toBe('# Mine\n');
    expect(entry('src/styles.css')).toMatchObject({ exportChanged: true });
    expect(view.contents.get('src/styles.css')).toBe('@import "tailwindcss";\n');
    expect(entry('package.json')).toMatchObject({ managed: true });
    expect(view.contents.get('package.json')).toBe('fresh scaffold');
    expect(entry('orngpages/site-kit/index.js')).toMatchObject({ generated: true });
    expect(entry('src/orngpages/theme.css')).toMatchObject({ generated: true });
  });

  it('shows photos from their address and never as text', () => {
    expect(entry('public/images/a-hero.webp')).toMatchObject({
      size: null,
      generated: true,
      image: { url: 'https://cdn/assets/p/a/hero.webp' },
    });
    expect(view.contents.has('public/images/a-hero.webp')).toBe(false);
  });

  it('falls back to the saved files when there is no export', () => {
    const plain = buildTreeView(saved, null, { pageFiles: [] });
    expect(plain.partial).toBe(true);
    expect(plain.entries.find((item) => item.path === 'package.json')).toMatchObject({
      managed: true,
    });
    expect(plain.contents.get('package.json')).toBe('old scaffold');
  });

  it('gives an ETag that changes with the files, the locks and the plan', () => {
    const meta = { contentVersion: 3, lockedPaths: [], canEdit: true };
    const etag = treeEtag(view, meta);
    expect(treeEtag(view, meta)).toBe(etag);
    expect(treeEtag(view, { ...meta, lockedPaths: ['src/'] })).not.toBe(etag);
    expect(treeEtag(view, { ...meta, canEdit: false })).not.toBe(etag);
    const changed = buildTreeView(new Map([...saved, ['src/pages/Home.tsx', 'new']]), exported, {
      pageFiles: [],
    });
    expect(treeEtag(changed, meta)).not.toBe(etag);
    expect(etagMatches(`W/${etag}, "other"`, etag)).toBe(true);
    expect(etagMatches('"other"', etag)).toBe(false);
    expect(etagMatches(undefined, etag)).toBe(false);
  });
});
