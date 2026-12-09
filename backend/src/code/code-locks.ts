import {
  FOLDER_KEEP_FILE,
  isLockedPath,
  isManagedPath,
  MAX_LOCKED_PATHS,
  moveLocks,
} from '@repo/shared';

/** The part of a `FileEdit` lock bookkeeping needs (kept apart from the code store to avoid an import cycle). */
type EditPaths =
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'write' | 'replace' | 'delete'; path: string };

/** CE1.13.3: "the agent" is any AI edit and anything written during a run (the design pack writes as MIGRATION).
 * MCP-SERVER-PLAN MC0.4: an outside AI tool (`EXTERNAL`) is held to the owner's locks the same way. */
export function isAgentEdit(meta: { source: string; runId?: string | null }): boolean {
  return meta.source === 'AI' || meta.source === 'EXTERNAL' || Boolean(meta.runId);
}

/**
 * CE1.13.3: the first locked path an agent edit touches, or null. Checked on the edits themselves (so the refusal
 * names the lock before any other error) and on the final diff (`changed`: a rename elsewhere that rewrites a locked
 * file's imports, a fix that reaches another file).
 */
export function agentLockViolation(
  meta: { source: string; runId?: string | null },
  locks: readonly string[],
  edits: readonly EditPaths[],
  changed: Iterable<string> = [],
): string | null {
  if (!isAgentEdit(meta) || locks.length === 0) return null;
  const touched = [
    ...edits.flatMap((edit) => (edit.kind === 'rename' ? [edit.from, edit.to] : [edit.path])),
    ...changed,
  ];
  return touched.find((path) => isLockedPath(path, locks)) ?? null;
}

/** CE1.13.1, CE1.13.6: the lock list to store. Adding a lock needs a plan (`canAdd`); removing always works. */
export function resolveLocks(
  requested: readonly string[],
  files: Iterable<string>,
  current: readonly string[],
  canAdd: boolean,
): string[] {
  const next = normaliseLocks(requested, files, current);
  if (!canAdd && next.some((path) => !current.includes(path))) {
    throw new LockPlanRequiredError();
  }
  return next;
}

/** CODE-EXPORT-PLAN CE1.13.3: the agent's refusal when it touches a locked file (message, hint). */
export function lockedMessage(path: string): [string, string] {
  return [
    `${path} is locked by the owner, so you can't change it.`,
    'Tell the owner in one or two sentences what you wanted to change in that file and why, and ask them to unlock it in the Code view (or to make the change themselves). Carry on with the rest of the request.',
  ];
}

/** Thrown for a lock request the API refuses (the controller answers 422 with the message). */
export class LockPathError extends Error {}

/** CE1.13.6: adding a lock needs a plan (the controller answers 403 `PLAN_REQUIRED`). */
export class LockPlanRequiredError extends Error {}

/**
 * CE1.13.1: the owner's lock list, cleaned. A file lock names an existing file; a folder lock ends with `/` and has
 * files under it. Never managed files, the generated `orngpages/` folder, `..` or absolute paths. Deduped, sorted.
 */
export function normaliseLocks(
  paths: readonly string[],
  files: Iterable<string>,
  /** Locks already stored: one whose file has gone since is dropped quietly instead of refused. */
  previous: readonly string[] = [],
): string[] {
  const existing = [...files].filter(
    (path) => path !== FOLDER_KEEP_FILE && !path.endsWith(`/${FOLDER_KEEP_FILE}`),
  );
  const out = new Set<string>();
  for (const raw of paths) {
    const path = raw
      .trim()
      .replace(/^\.\//, '')
      .replaceAll(/\/{2,}/g, '/');
    if (
      path === '' ||
      path === '/' ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((part) => part === '..' || part === '.')
    ) {
      throw new LockPathError(`"${raw}" isn't a file or folder in this project.`);
    }
    if (isManagedPath(path) || path === 'orngpages/' || path.startsWith('orngpages/')) {
      throw new LockPathError(`${path} is generated, so it can't be locked.`);
    }
    const known = path.endsWith('/')
      ? existing.some((file) => file.startsWith(path))
      : existing.includes(path);
    if (!known && previous.includes(path)) {
      continue;
    }
    if (!known) {
      throw new LockPathError(`${path} isn't a file or folder in this project.`);
    }
    out.add(path);
  }
  if (out.size > MAX_LOCKED_PATHS) {
    throw new LockPathError(`At most ${MAX_LOCKED_PATHS} files and folders can be locked.`);
  }
  return [...out].toSorted();
}

/**
 * CE1.13.7: the locks after an owner's (or undo, restore, template) edit. Renamed files keep their lock; a folder whose
 * files all moved to one new folder moves with them; locks on files or folders that are gone are dropped.
 */
export function locksAfterOwnerEdit(
  locks: readonly string[],
  edits: readonly EditPaths[],
  next: ReadonlyMap<string, string>,
): string[] {
  let moved = [...locks];
  const renames = edits.flatMap((edit) => (edit.kind === 'rename' ? [edit] : []));
  for (const rename of renames) {
    moved = moveLocks(moved, rename.from, rename.to);
  }
  // A folder lock whose files were moved one by one into a single new folder follows them.
  moved = moved.map((lock) => {
    if (!lock.endsWith('/') || [...next.keys()].some((path) => path.startsWith(lock))) {
      return lock;
    }
    const targets = new Set(
      renames
        .filter((rename) => rename.from.startsWith(lock))
        .map((rename) => {
          const rest = rename.from.slice(lock.length);
          return rename.to.endsWith(rest) ? rename.to.slice(0, rename.to.length - rest.length) : '';
        }),
    );
    const [target] = [...targets];
    return targets.size === 1 && target && target.endsWith('/') ? target : lock;
  });
  const kept = moved.filter((lock) =>
    lock.endsWith('/') ? [...next.keys()].some((path) => path.startsWith(lock)) : next.has(lock),
  );
  return [...new Set(kept)].toSorted();
}

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|@import\s+(?:url\()?)["']([^"']+)["']/g;
const CODE_EXT_RE = /\.(?:tsx|ts|css|json)$/;

/** A module path without its extension or a trailing `/index`, so `./Hero`, `./Hero.tsx` and `@/sections/Hero` match. */
function moduleKey(path: string): string {
  return path.replace(CODE_EXT_RE, '').replace(/\/index$/, '');
}

function resolveSpecifier(from: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return moduleKey(`src/${specifier.slice(2)}`);
  if (!specifier.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return moduleKey(parts.join('/'));
}

/** Locked files some other file uses: imported by it, or named in `site.json` (a page). */
function usedLockedFiles(
  files: ReadonlyMap<string, string>,
  locks: readonly string[],
): Set<string> {
  const locked = [...files.keys()].filter(
    (path) => CODE_EXT_RE.test(path) && path !== 'site.json' && isLockedPath(path, locks),
  );
  if (locked.length === 0) return new Set();
  const byKey = new Map(locked.map((path) => [moduleKey(path), path]));
  const used = new Set<string>();
  for (const [path, content] of files) {
    if (path === 'site.json') {
      for (const file of locked) if (content.includes(`"${file}"`)) used.add(file);
      continue;
    }
    if (!CODE_EXT_RE.test(path) || isManagedPath(path)) continue;
    for (const match of content.matchAll(IMPORT_RE)) {
      const target = resolveSpecifier(path, match[1]!);
      const hit = target ? byKey.get(target) : undefined;
      if (hit && hit !== path) used.add(hit);
    }
  }
  return used;
}

/**
 * CE1.13.8 (eval 2026-11-05): a locked file the site used before an agent edit must still be used after it. Without
 * this, a redesign left the locked hero untouched but put a new hero on the home page, so the owner's hero was gone.
 */
export function agentDroppedLockedFile(
  meta: { source: string; runId?: string | null },
  locks: readonly string[],
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string | null {
  if (!isAgentEdit(meta) || locks.length === 0) return null;
  const still = usedLockedFiles(after, locks);
  return [...usedLockedFiles(before, locks)].find((path) => !still.has(path)) ?? null;
}

/** CE1.13.8: the agent's refusal when an edit would take a locked file off the site (message, hint). */
export function droppedLockedMessage(path: string): [string, string] {
  return [
    `${path} is locked by the owner and must stay on the site: this change would stop using it.`,
    'Keep using that file where it was used (you can change the files around it). If the owner wants it gone or replaced, ask them to unlock it in the Code view first.',
  ];
}
