import { describe, expect, it } from 'vitest';
import { planPull, type RepoEntry } from './plan-pull';
import { repoPathKind } from './repo-paths';
import { sniffImage } from './bring-images';
import { decodeText, shownImages } from './import-tree';

const plan = (
  theirs: Record<string, Partial<RepoEntry>>,
  sides: { base?: Record<string, string>; ours?: Record<string, string> } = {},
) =>
  planPull({
    base: new Map(Object.entries(sides.base ?? {})),
    baseIsCommit: true,
    theirs: new Map(
      Object.entries(theirs).map(([path, entry]) => [
        path,
        { sha: `theirs-${path}`, size: 10, mode: '100644', ...entry },
      ]),
    ),
    ours: new Map(Object.entries(sides.ours ?? {})),
    supabase: false,
    choices: new Map(),
  });

describe('What a commit may bring in (GC11.2)', () => {
  it('no path reaches anything but the project’s own files', () => {
    for (const path of [
      '../src/x.ts',
      'src/../../x.ts',
      '/src/x.ts',
      'src//x.ts',
      'src\\x.ts',
      '.git/config',
      '.gitmodules',
      '.github/workflows/x.yml',
      'node_modules/x/index.ts',
      'dist/index.ts',
      'LICENSE',
    ]) {
      expect([path, repoPathKind(path, true).kind]).toEqual([path, 'other']);
    }
    for (const path of ['src/a.sh', 'src/a.html', 'app/x.exe', 'public/images/a b.png']) {
      expect([path, repoPathKind(path, true).kind]).toEqual([path, 'ignored']);
    }
    expect(repoPathKind('src/a/b.tsx', false)).toEqual({ kind: 'code' });
    // Server code only where a Supabase project is connected.
    expect(repoPathKind('supabase/functions/hello/index.ts', false).kind).toBe('ignored');
    expect(repoPathKind('supabase/functions/hello/index.ts', true).kind).toBe('code');
  });

  it('symlinks, submodules and oversized files stay out, named with the reason', () => {
    const result = plan({
      'src/link.ts': { mode: '120000' },
      'src/sub.ts': { mode: '160000' },
      'src/huge.ts': { size: 50 * 1024 * 1024 },
      'public/images/huge.png': { size: 50 * 1024 * 1024 },
    });
    expect(result.take).toEqual([]);
    expect(result.images).toEqual([]);
    expect(result.ignored).toHaveLength(4);
  });

  it('a file the project has that became unreadable stops the pull: our push would overwrite it', () => {
    const result = plan(
      { 'src/a.ts': { mode: '120000' } },
      { base: { 'src/a.ts': 'x' }, ours: { 'src/a.ts': 'x' } },
    );
    expect(result.blocked).toMatchObject({ path: 'src/a.ts' });
  });

  it('without a shared commit every difference is a question, never a guess', () => {
    const result = plan({ 'src/a.ts': {} }, { ours: { 'src/a.ts': 'mine' } });
    expect(result.conflicts).toMatchObject([{ path: 'src/a.ts', change: 'both' }]);
  });
});

describe('Untrusted bytes (GC11.2, GC11.4)', () => {
  it('images go by their first bytes; an SVG or a script with an image name is refused', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(Buffer.from('<script>alert(1)</script>'))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });

  it('text must be UTF-8', () => {
    expect(decodeText(Buffer.from('café'))).toBe('café');
    expect(decodeText(Buffer.from([0x63, 0xe9]))).toBeNull();
    expect(decodeText(Buffer.from('a\0b'))).toBeNull();
  });

  it('finds the images code shows, and only those at the start of an address', () => {
    const known = new Set(['public/images/a.png', 'public/images/team/b.jpg']);
    expect(
      shownImages(
        [
          '<img src="/images/a.png" />',
          'url(/images/team/b.jpg)',
          'https://x.com/images/a.png',
          '/images/none.png',
        ],
        known,
      ),
    ).toEqual(['public/images/a.png', 'public/images/team/b.jpg']);
    expect(shownImages(['https://x.com/images/a.png'], known)).toEqual([]);
  });
});
