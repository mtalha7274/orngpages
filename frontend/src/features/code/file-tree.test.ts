import type { CodeVersionDto } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { lastAiRun } from './ai-changes';
import { breadcrumbOf, buildTree, childrenOf, lockCovering, toggleLock } from './file-tree';

describe('lockCovering (CE1.13)', () => {
  const locks = ['src/sections/', 'src/sections/cards/', 'theme.json'];

  it('matches a file lock exactly, not by prefix', () => {
    expect(lockCovering(locks, { path: 'theme.json', kind: 'file' })).toBe('theme.json');
    expect(lockCovering(['src/Hero.tsx'], { path: 'src/Hero.tsx.bak', kind: 'file' })).toBeNull();
  });

  it('covers everything inside a locked folder, nearest lock first', () => {
    expect(lockCovering(locks, { path: 'src/sections/Hero.tsx', kind: 'file' })).toBe(
      'src/sections/',
    );
    expect(lockCovering(locks, { path: 'src/sections/cards/Card.tsx', kind: 'file' })).toBe(
      'src/sections/cards/',
    );
    expect(lockCovering(locks, { path: 'src/sections', kind: 'folder' })).toBe('src/sections/');
  });

  it('does not treat a sibling with the same prefix as inside', () => {
    expect(lockCovering(locks, { path: 'src/sections-old/A.tsx', kind: 'file' })).toBeNull();
    expect(lockCovering(locks, { path: 'src', kind: 'folder' })).toBeNull();
  });

  it('a folder lock replaces the locks inside it; unlocking removes only that entry', () => {
    expect(toggleLock(['src/sections/Hero.tsx', 'theme.json'], 'src/sections/', true)).toEqual([
      'theme.json',
      'src/sections/',
    ]);
    expect(toggleLock(locks, 'src/sections/', false)).toEqual([
      'src/sections/cards/',
      'theme.json',
    ]);
  });
});

const version = (
  id: string,
  source: CodeVersionDto['source'],
  paths: string[],
  revertedAt: string | null = null,
): CodeVersionDto => ({ id, source, summary: '', paths, createdAt: '', revertedAt });

describe('lastAiRun (CE1.14)', () => {
  it('groups the newest AI versions and points at the version before them', () => {
    const run = lastAiRun([
      version('v5', 'OWNER', ['README.md']),
      version('v4', 'AI', ['src/sections/Hero.tsx']),
      version('v3', 'MIGRATION', ['src/sections/About.tsx']),
      version('v2', 'AI', ['theme.json']),
      version('v1', 'OWNER', ['src/pages/Home.tsx']),
    ]);
    expect(run?.beforeVersionId).toBe('v1');
    expect([...(run?.paths ?? [])].toSorted()).toEqual([
      'src/sections/About.tsx',
      'src/sections/Hero.tsx',
      'theme.json',
    ]);
  });

  it('skips undone versions and has no "before" when the run made the first version', () => {
    const run = lastAiRun([
      version('v2', 'AI', ['a.md'], '2026-11-01'),
      version('v1', 'AI', ['b.md']),
    ]);
    expect(run).toEqual({ paths: new Set(['b.md']), beforeVersionId: null });
    expect(lastAiRun([version('v1', 'OWNER', ['a.md'])])).toBeNull();
  });
});

const file = (path: string) => ({ path, managed: false, protected: false });

describe('the breadcrumb (CE1.10)', () => {
  const nodes = buildTree(
    [
      'README.md',
      'src/App.tsx',
      'src/sections/Hero.tsx',
      'src/pages/Home.tsx',
      'src/sections/.gitkeep',
    ].map(file),
  );

  it('splits a path into the root, its folders and the file', () => {
    expect(breadcrumbOf('src/sections/Hero.tsx')).toEqual([
      { name: null, path: '', kind: 'folder' },
      { name: 'src', path: 'src', kind: 'folder' },
      { name: 'sections', path: 'src/sections', kind: 'folder' },
      { name: 'Hero.tsx', path: 'src/sections/Hero.tsx', kind: 'file' },
    ]);
  });

  it('lists a folder like the tree: folders first, keep files hidden', () => {
    expect(childrenOf(nodes, '')?.map((node) => node.name)).toEqual(['src', 'README.md']);
    expect(childrenOf(nodes, 'src')?.map((node) => node.name)).toEqual([
      'pages',
      'sections',
      'App.tsx',
    ]);
    expect(childrenOf(nodes, 'src/sections')?.map((node) => node.path)).toEqual([
      'src/sections/Hero.tsx',
    ]);
    expect(childrenOf(nodes, 'src/missing')).toBeNull();
  });
});
