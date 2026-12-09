import { describe, expect, it } from 'vitest';
import { applyEdit } from './code-store.service';
import {
  agentDroppedLockedFile,
  agentLockViolation,
  LockPathError,
  LockPlanRequiredError,
  locksAfterOwnerEdit,
  resolveLocks,
} from './code-locks';
import { fixJsonFiles } from './json-fixes';

const FILES = ['site.json', 'src/sections/Hero.tsx', 'src/sections/Footer.tsx', 'src/lib/util.ts'];

/** Paths whose content differs between two trees (the store's final diff). */
function changed(before: Map<string, string>, after: Map<string, string>): string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((path) => before.get(path) !== after.get(path));
}

const write = (path: string) => ({ kind: 'write' as const, path, content: 'x' });

describe('locks hold against the agent (CE1.13.3)', () => {
  it('refuses an outside AI tool too (MCP-SERVER-PLAN MC0.4), and never the owner', () => {
    const locks = ['src/sections/Hero.tsx'];
    expect(
      agentLockViolation({ source: 'EXTERNAL' }, locks, [write('src/sections/Hero.tsx')]),
    ).toBe('src/sections/Hero.tsx');
    expect(
      agentLockViolation({ source: 'OWNER' }, locks, [write('src/sections/Hero.tsx')]),
    ).toBeNull();
  });

  it('refuses an AI edit of a locked file', () => {
    expect(
      agentLockViolation(
        { source: 'AI' },
        ['src/sections/Hero.tsx'],
        [write('src/sections/Hero.tsx')],
      ),
    ).toBe('src/sections/Hero.tsx');
  });

  it('refuses a MIGRATION edit made during a run (the design pack)', () => {
    expect(
      agentLockViolation(
        { source: 'MIGRATION', runId: 'run-1' },
        ['src/sections/Hero.tsx'],
        [{ kind: 'delete', path: 'src/sections/Hero.tsx' }],
      ),
    ).toBe('src/sections/Hero.tsx');
  });

  it('covers every file under a locked folder, new files included', () => {
    const locks = ['src/sections/'];
    expect(agentLockViolation({ source: 'AI' }, locks, [write('src/sections/New.tsx')])).toBe(
      'src/sections/New.tsx',
    );
    expect(
      agentLockViolation({ source: 'AI' }, locks, [
        { kind: 'rename', from: 'src/lib/util.ts', to: 'src/sections/util.ts' },
      ]),
    ).toBe('src/sections/util.ts');
    expect(agentLockViolation({ source: 'AI' }, locks, [write('src/lib/util.ts')])).toBeNull();
  });

  it('refuses a rename elsewhere whose import rewriting changes a locked file', () => {
    const before = new Map([
      ['src/lib/util.ts', 'export const x = 1;\n'],
      ['src/sections/Hero.tsx', "import { x } from '../lib/util';\nexport default () => x;\n"],
    ]);
    const after = new Map(before);
    const rename = { kind: 'rename' as const, from: 'src/lib/util.ts', to: 'src/lib/helpers.ts' };
    applyEdit(after, rename);
    expect(after.get('src/sections/Hero.tsx')).toContain('../lib/helpers');
    const locks = ['src/sections/Hero.tsx'];
    // The edit itself names no locked file; the final diff does.
    expect(agentLockViolation({ source: 'AI' }, locks, [rename])).toBeNull();
    expect(agentLockViolation({ source: 'AI' }, locks, [], changed(before, after))).toBe(
      'src/sections/Hero.tsx',
    );
  });

  it("doesn't restrict the owner, undo or a template started by the owner", () => {
    const locks = ['src/sections/'];
    const edits = [write('src/sections/Hero.tsx')];
    expect(agentLockViolation({ source: 'OWNER' }, locks, edits)).toBeNull();
    expect(agentLockViolation({ source: 'REVERT' }, locks, edits)).toBeNull();
    expect(agentLockViolation({ source: 'TEMPLATE' }, locks, edits)).toBeNull();
    // The agent's own undo carries its run, so locks hold.
    expect(agentLockViolation({ source: 'REVERT', runId: 'run-1' }, locks, edits)).toBe(
      'src/sections/Hero.tsx',
    );
  });

  it('build fixes skip locked files (CE1.13.4)', () => {
    const files = new Map([['app/schema.json', '{ "version": 1, "collections": {}, }']]);
    expect(fixJsonFiles(files, ['app/schema.json'], (path) => path === 'app/schema.json')).toEqual(
      [],
    );
    expect(files.get('app/schema.json')).toBe('{ "version": 1, "collections": {}, }');
  });
});

describe('setting locks (CE1.13.1, CE1.13.6)', () => {
  it('needs a plan to add a lock, but removing always works', () => {
    expect(() => resolveLocks(['src/sections/Hero.tsx'], FILES, [], false)).toThrow(
      LockPlanRequiredError,
    );
    expect(resolveLocks([], FILES, ['src/sections/Hero.tsx'], false)).toEqual([]);
    expect(
      resolveLocks(['src/sections/Hero.tsx'], FILES, ['src/sections/Hero.tsx', 'site.json'], false),
    ).toEqual(['src/sections/Hero.tsx']);
    expect(resolveLocks(['src/sections/', 'site.json', 'site.json'], FILES, [], true)).toEqual([
      'site.json',
      'src/sections/',
    ]);
  });

  it('refuses paths that are not the project’s own files', () => {
    for (const path of [
      '../etc/passwd',
      '/site.json',
      'src/App.tsx',
      'orngpages/x.ts',
      'nope.ts',
      'src/none/',
    ]) {
      expect(() => resolveLocks([path], [...FILES, 'src/App.tsx'], [], true)).toThrow(
        LockPathError,
      );
    }
  });

  it('drops a stored lock whose file is gone instead of refusing the request', () => {
    expect(
      resolveLocks(['gone.tsx', 'site.json'], FILES, ['gone.tsx', 'site.json'], false),
    ).toEqual(['site.json']);
  });
});

describe('locks follow owner renames (CE1.13.7)', () => {
  it('moves file and folder locks and drops deleted ones', () => {
    const next = new Map([
      ['src/blocks/Hero.tsx', ''],
      ['src/blocks/Footer.tsx', ''],
      ['src/Main.tsx', ''],
    ]);
    expect(
      locksAfterOwnerEdit(
        ['src/sections/', 'src/App2.tsx', 'src/Gone.tsx'],
        [
          { kind: 'rename', from: 'src/sections/Hero.tsx', to: 'src/blocks/Hero.tsx' },
          { kind: 'rename', from: 'src/sections/Footer.tsx', to: 'src/blocks/Footer.tsx' },
          { kind: 'rename', from: 'src/App2.tsx', to: 'src/Main.tsx' },
          { kind: 'delete', path: 'src/Gone.tsx' },
        ],
        next,
      ),
    ).toEqual(['src/Main.tsx', 'src/blocks/']);
  });
});

/** A one-page site whose home page imports what `home` says (CE1.13.8). */
const site = (home: string) =>
  new Map([
    ['site.json', '{"pages":[{"path":"/","file":"src/pages/Home.tsx"}]}'],
    ['src/pages/Home.tsx', home],
    ['src/sections/Hero.tsx', 'export default function Hero() { return null; }'],
    ['src/sections/HeroResort.tsx', 'export default function HeroResort() { return null; }'],
  ]);

describe('a locked file stays on the site (CE1.13.8)', () => {
  const before = site("import Hero from '../sections/Hero';\nexport default () => <Hero />;");
  const swapped = site(
    "import HeroResort from '../sections/HeroResort';\nexport default () => <HeroResort />;",
  );
  const ai = { source: 'AI' };
  const locks = ['src/sections/Hero.tsx'];

  it('refuses an agent edit that stops using a locked section (the eval redesign)', () => {
    expect(agentDroppedLockedFile(ai, locks, before, swapped)).toBe('src/sections/Hero.tsx');
    expect(
      agentDroppedLockedFile({ source: 'MIGRATION', runId: 'run-1' }, locks, before, swapped),
    ).toBe('src/sections/Hero.tsx');
  });

  it('allows edits that keep using it, through any import form', () => {
    const alias = site("import Hero from '@/sections/Hero.tsx';\nexport default () => <Hero />;");
    expect(agentDroppedLockedFile(ai, locks, before, alias)).toBeNull();
    expect(agentDroppedLockedFile(ai, locks, before, before)).toBeNull();
  });

  it("doesn't apply to the owner, or to a locked file that wasn't used", () => {
    expect(agentDroppedLockedFile({ source: 'OWNER' }, locks, before, swapped)).toBeNull();
    expect(agentDroppedLockedFile(ai, ['src/sections/HeroResort.tsx'], before, before)).toBeNull();
  });

  it('keeps a locked page listed in site.json', () => {
    const pageLocks = ['src/pages/Home.tsx'];
    const unlisted = new Map(before).set('site.json', '{"pages":[]}');
    expect(agentDroppedLockedFile(ai, pageLocks, before, unlisted)).toBe('src/pages/Home.tsx');
  });
});
