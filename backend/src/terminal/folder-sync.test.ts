import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileEdit } from '../code/code-store.service';
import { ProjectFolderSync, sha, type SyncSaveResult, type SyncStore } from './folder-sync';
import {
  isSyncedPath,
  locateProjectFolder,
  markProjectFolder,
  namedFolder,
  projectFolder,
} from './terminal-paths';
import { agentsMd, writeRulesFiles } from './terminal-rules';

const PROJECT = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

/** The code store as the folder sees it: files, locks, each file's sha checked (`expect`), and a build gate that
 * refuses any file containing BROKEN. */
class FakeStore implements SyncStore {
  files = new Map<string, string>();
  locks: string[] = [];
  saves: { edits: FileEdit[]; expect: Record<string, string | null>; summary: string }[] = [];
  busy = false;
  version = 0;

  readFiles(): Promise<Map<string, string>> {
    return Promise.resolve(new Map(this.files));
  }

  lockedPaths(): Promise<readonly string[]> {
    return Promise.resolve(this.locks);
  }

  save(
    _projectId: string,
    edits: FileEdit[],
    expected: Record<string, string | null>,
    summary: string,
  ): Promise<SyncSaveResult> {
    this.saves.push({ edits, expect: expected, summary });
    if (this.busy) {
      return Promise.resolve({ ok: false, code: 'BUSY', message: 'Busy.', diagnostics: [] });
    }
    for (const [path, sha256] of Object.entries(expected)) {
      const current = this.files.get(path);
      if ((current === undefined ? null : sha(current)) !== sha256) {
        return Promise.resolve({
          ok: false,
          code: 'CONFLICT',
          message: `${path} changed since you read it.`,
          diagnostics: [],
        });
      }
    }
    const next = new Map(this.files);
    for (const edit of edits) {
      if (edit.kind === 'write') next.set(edit.path, edit.content);
      if (edit.kind === 'delete') next.delete(edit.path);
    }
    const broken = [...next].find(([, content]) => content.includes('BROKEN'));
    if (broken) {
      return Promise.resolve({
        ok: false,
        code: 'BUILD_FAILED',
        message: 'The site did not build.',
        diagnostics: [{ file: broken[0], line: 1, column: 1, message: 'Unexpected token' }],
      });
    }
    this.files = next;
    this.version += 1;
    return Promise.resolve({
      ok: true,
      versionId: `v${this.version}`,
      paths: edits.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path)),
    });
  }
}

describe('ProjectFolderSync (OS5.1)', () => {
  let root: string;
  let folder: string;
  let store: FakeStore;
  let sync: ProjectFolderSync;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'terminal-sync-'));
    folder = projectFolder(root, PROJECT);
    store = new FakeStore();
    store.files.set('site.json', '{"pages":[]}');
    store.files.set('src/sections/Hero.tsx', 'export function Hero() { return null; }');
    store.files.set('src/App.tsx', 'export default function App() {}');
    sync = new ProjectFolderSync(PROJECT, folder, store);
  });

  afterEach(async () => {
    await sync.close();
    await rm(root, { recursive: true, force: true });
  });

  const read = (path: string) => readFile(join(folder, path), 'utf8');
  const write = async (path: string, content: string) => {
    await mkdir(join(folder, path, '..'), { recursive: true });
    await writeFile(join(folder, path), content);
  };

  it('writes the project out on open, with the base kept in the folder', async () => {
    await sync.open({ watch: false });
    expect(await read('site.json')).toBe('{"pages":[]}');
    expect(await read('src/sections/Hero.tsx')).toContain('Hero');
    const base = JSON.parse(await read('.orngpages/sync.json')) as Record<string, string>;
    expect(base['site.json']).toBe(sha('{"pages":[]}'));
    expect(store.saves).toHaveLength(0);
  });

  it('saves a change made in the folder through the gate, with the sha it started from', async () => {
    await sync.open({ watch: false });
    await write('src/sections/Hero.tsx', 'export function Hero() { return <h1>Hi</h1>; }');
    await write('src/sections/About.tsx', 'export function About() { return null; }');
    await sync.scanNow();
    expect(store.saves).toHaveLength(1);
    expect(store.saves[0]!.expect).toEqual({
      'src/sections/Hero.tsx': sha('export function Hero() { return null; }'),
      'src/sections/About.tsx': null,
    });
    expect(store.saves[0]!.summary).toMatch(/in the terminal$/);
    expect(store.files.get('src/sections/About.tsx')).toContain('About');
    expect(sync.status.state).toBe('saved');
    // Saved: the next scan has nothing to send.
    await sync.scanNow();
    expect(store.saves).toHaveLength(1);
  });

  it('keeps a change that does not build in the folder, unsaved, with the reasons in last-save.md', async () => {
    await sync.open({ watch: false });
    await write('src/sections/Hero.tsx', 'BROKEN');
    await sync.scanNow();
    expect(store.files.get('src/sections/Hero.tsx')).not.toBe('BROKEN');
    expect(await read('src/sections/Hero.tsx')).toBe('BROKEN');
    expect(sync.status.state).toBe('refused');
    expect(sync.status.diagnostics[0]?.message).toBe('Unexpected token');
    const report = await read('.orngpages/last-save.md');
    expect(report).toContain('refused');
    expect(report).toContain('src/sections/Hero.tsx:1:1: Unexpected token');
    // Fixed in the folder: saved on the next scan.
    await write('src/sections/Hero.tsx', 'export function Hero() { return <p />; }');
    await sync.scanNow();
    expect(store.files.get('src/sections/Hero.tsx')).toBe(
      'export function Hero() { return <p />; }',
    );
    expect(sync.status.state).toBe('saved');
  });

  it('clears a refusal once the broken file is gone from the folder', async () => {
    await sync.open({ watch: false });
    await write('src/sections/Broken.tsx', 'BROKEN');
    await sync.scanNow();
    expect(sync.status.state).toBe('refused');
    await rm(join(folder, 'src/sections/Broken.tsx'));
    await sync.scanNow();
    expect(sync.status.state).toBe('idle');
    expect(store.saves).toHaveLength(1);
    expect(await read('.orngpages/last-save.md')).not.toContain('refused');
  });

  it('puts back a file the owner locked, and never sends it', async () => {
    store.locks = ['src/sections/'];
    await sync.open({ watch: false });
    await write('src/sections/Hero.tsx', 'export function Hero() { return <b />; }');
    await write('site.json', '{"pages":[1]}');
    await sync.scanNow();
    expect(store.saves).toHaveLength(1);
    expect(store.saves[0]!.edits.map((edit) => (edit.kind === 'write' ? edit.path : ''))).toEqual([
      'site.json',
    ]);
    expect(await read('src/sections/Hero.tsx')).toBe('export function Hero() { return null; }');
    expect(sync.status.message).toMatch(/locked/);
  });

  it('puts back generated (managed) files', async () => {
    await sync.open({ watch: false });
    await write('src/App.tsx', 'changed');
    await sync.scanNow();
    expect(store.saves).toHaveLength(0);
    expect(await read('src/App.tsx')).toBe('export default function App() {}');
    expect(sync.status.state).toBe('refused');
  });

  it("on a conflict with another writer, keeps theirs and moves the folder's copy aside", async () => {
    await sync.open({ watch: false });
    // The builder's AI saved meanwhile.
    store.files.set('src/sections/Hero.tsx', 'export function Hero() { return <i>AI</i>; }');
    await write('src/sections/Hero.tsx', 'export function Hero() { return <u>mine</u>; }');
    await sync.scanNow();
    expect(store.files.get('src/sections/Hero.tsx')).toContain('AI');
    expect(await read('src/sections/Hero.tsx')).toContain('AI');
    expect(await read('.orngpages/conflicts/src/sections/Hero.tsx')).toContain('mine');
    expect(sync.status.state).toBe('conflict');
  });

  it('pulls other writers’ saves into the folder and keeps unsaved local edits', async () => {
    await sync.open({ watch: false });
    store.files.set('site.json', '{"pages":["new"]}');
    store.files.delete('src/sections/Hero.tsx');
    store.files.set('src/sections/New.tsx', 'export function New() {}');
    await sync.pull();
    expect(await read('site.json')).toBe('{"pages":["new"]}');
    expect(existsSync(join(folder, 'src/sections/Hero.tsx'))).toBe(false);
    expect(await read('src/sections/New.tsx')).toContain('New');
    expect(store.saves).toHaveLength(0);
  });

  it('sends a file deleted in the folder as a delete', async () => {
    await sync.open({ watch: false });
    await rm(join(folder, 'src/sections/Hero.tsx'));
    await sync.scanNow();
    expect(store.saves[0]!.edits).toEqual([{ kind: 'delete', path: 'src/sections/Hero.tsx' }]);
    expect(store.files.has('src/sections/Hero.tsx')).toBe(false);
  });

  it('waits for the builder’s AI, then saves', async () => {
    await sync.open({ watch: false });
    store.busy = true;
    await write('site.json', '{"pages":[2]}');
    await sync.scanNow();
    expect(sync.status.state).toBe('busy');
    store.busy = false;
    await sync.scanNow();
    expect(store.files.get('site.json')).toBe('{"pages":[2]}');
  });

  it('ignores the rules files, hidden folders, tool folders and symlinks', async () => {
    await sync.open({ watch: false });
    await writeRulesFiles(folder);
    await write('.claude/settings.json', '{}');
    await write('node_modules/x/index.js', 'x');
    const secret = join(root, 'secret.txt');
    await writeFile(secret, 'TOP SECRET');
    await symlink(secret, join(folder, 'src/sections/Leak.md'));
    await sync.scanNow();
    expect(store.saves).toHaveLength(0);
  });

  it('saves edits made while nothing was watching on the next open', async () => {
    await sync.open({ watch: false });
    await sync.close();
    await write('site.json', '{"pages":["offline"]}');
    sync = new ProjectFolderSync(PROJECT, folder, store);
    await sync.open({ watch: false });
    expect(store.files.get('site.json')).toBe('{"pages":["offline"]}');
  });

  it('saves a change by itself while watching', async () => {
    await sync.open();
    await write('src/sections/Watched.tsx', 'export function Watched() {}');
    await expect
      .poll(() => store.files.get('src/sections/Watched.tsx'), { timeout: 5000 })
      .toBe('export function Watched() {}');
  });
});

describe('project folders (OS5.1)', () => {
  it('keeps each project in its own folder under the root', () => {
    expect(projectFolder('/data/projects', PROJECT)).toBe(`/data/projects/${PROJECT}`);
    expect(() => projectFolder('/data/projects', '../etc')).toThrow('Not a project id.');
    expect(() => projectFolder('/data/projects', `${PROJECT}/..`)).toThrow('Not a project id.');
    expect(() => projectFolder('/data/projects', '')).toThrow('Not a project id.');
  });

  it('names a folder after the project address, never outside the root', () => {
    expect(namedFolder('/data/projects', 'petal-field')).toBe('/data/projects/petal-field');
    expect(() => namedFolder('/data/projects', '../etc')).toThrow('Not a project address.');
    expect(() => namedFolder('/data/projects', 'a/b')).toThrow('Not a project address.');
    expect(() => namedFolder('/data/projects', '')).toThrow('Not a project address.');
  });

  it('moves a folder named by id, or by an old address, to the project address', async () => {
    const root = await mkdtemp(join(tmpdir(), 'terminal-folders-'));
    try {
      // Before 2026-12-10, folders were named by the project id.
      await mkdir(join(root, PROJECT, 'src'), { recursive: true });
      await writeFile(join(root, PROJECT, 'src', 'App.tsx'), 'old');
      const named = await locateProjectFolder(root, PROJECT, 'petal-field');
      expect(named).toBe(join(root, 'petal-field'));
      expect(await readFile(join(named, 'src', 'App.tsx'), 'utf8')).toBe('old');
      expect(existsSync(join(root, PROJECT))).toBe(false);
      await mkdir(join(named, '.orngpages'), { recursive: true });
      await markProjectFolder(named, PROJECT);

      // The address changed: the marked folder follows it.
      const renamed = await locateProjectFolder(root, PROJECT, 'petal-and-field');
      expect(renamed).toBe(join(root, 'petal-and-field'));
      expect(await readFile(join(renamed, 'src', 'App.tsx'), 'utf8')).toBe('old');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("leaves another project's folder alone when the address was taken before", async () => {
    const root = await mkdtemp(join(tmpdir(), 'terminal-folders-'));
    try {
      await mkdir(join(root, 'petal-field', '.orngpages'), { recursive: true });
      await markProjectFolder(join(root, 'petal-field'), 'ffffffff-0000-4000-8000-000000000000');
      const folder = await locateProjectFolder(root, PROJECT, 'petal-field');
      expect(folder).toBe(join(root, `petal-field-${PROJECT.slice(0, 8)}`));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('syncs site files only', () => {
    expect(isSyncedPath('src/sections/Hero.tsx')).toBe(true);
    expect(isSyncedPath('notes/plan.md')).toBe(true);
    expect(isSyncedPath('AGENTS.md')).toBe(false);
    expect(isSyncedPath('CLAUDE.md')).toBe(false);
    expect(isSyncedPath('.orngpages/sync.json')).toBe(false);
    expect(isSyncedPath('src/.env')).toBe(false);
    expect(isSyncedPath('node_modules/react/index.js')).toBe(false);
    expect(isSyncedPath('../outside.tsx')).toBe(false);
  });
});

describe('rules files (OS5.2)', () => {
  it("carries the build gate's rules and how saving works", () => {
    const text = agentsMd();
    expect(text).toContain('.orngpages/last-save.md');
    expect(text).toContain('@orngpages/site-kit');
    expect(text).toContain('dangerouslySetInnerHTML is not allowed');
    expect(text).not.toContain('apply_changes');
  });
});
