import { FOLDER_KEEP_FILE, isCodeFilePath } from '@repo/shared';

/** docs/CODE-VIEW-PLAN.md D3: the project's files as a folder tree. The store has only files; a folder exists
 * because something is in it (an empty one holds a hidden `.gitkeep`). */

export interface FileInfo {
  path: string;
  managed: boolean;
  protected: boolean;
  /** CE1.4: made by the export (`orngpages/`, deploy files); read-only. */
  generated?: boolean;
  /** CE1.4: a page file `site.json` lists (remove the page instead). */
  page?: boolean;
  /** CE1.4: shown as a thumbnail. */
  image?: boolean;
}

export type TreeNode =
  | { kind: 'folder'; name: string; path: string; children: TreeNode[] }
  | ({ kind: 'file'; name: string } & FileInfo);

const byName = (a: TreeNode, b: TreeNode) =>
  a.kind === b.kind
    ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
    : a.kind === 'folder'
      ? -1
      : 1;

export const isKeepFile = (path: string) => path.endsWith(`/${FOLDER_KEEP_FILE}`);

/** Folders first, then files, alphabetical; `.gitkeep` files are hidden but keep their folder. */
export function buildTree(files: readonly FileInfo[]): TreeNode[] {
  const root: TreeNode[] = [];
  const folders = new Map<string, TreeNode[]>([['', root]]);
  const folder = (path: string): TreeNode[] => {
    const existing = folders.get(path);
    if (existing) {
      return existing;
    }
    const parent = folder(parentOf(path));
    const children: TreeNode[] = [];
    parent.push({ kind: 'folder', name: path.split('/').pop()!, path, children });
    folders.set(path, children);
    return children;
  };
  for (const file of files) {
    const parent = folder(parentOf(file.path));
    if (!isKeepFile(file.path)) {
      parent.push({ kind: 'file', name: file.path.split('/').pop()!, ...file });
    }
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort(byName);
    for (const node of nodes) {
      if (node.kind === 'folder') {
        sort(node.children);
      }
    }
  };
  sort(root);
  return root;
}

/** A folder's entries as the tree shows them (folders first); `''` is the root. Null when the folder isn't there. */
export function childrenOf(nodes: readonly TreeNode[], folder: string): TreeNode[] | null {
  let list: readonly TreeNode[] = nodes;
  if (folder === '') {
    return [...list];
  }
  const parts = folder.split('/');
  for (let index = 0; index < parts.length; index += 1) {
    const path = parts.slice(0, index + 1).join('/');
    const next = list.find((node) => node.kind === 'folder' && node.path === path);
    if (!next || next.kind !== 'folder') {
      return null;
    }
    list = next.children;
  }
  return [...list];
}

/** A path's breadcrumb: the project root, each folder, then the file (VS Code's bar above the editor). */
export function breadcrumbOf(
  path: string,
): { name: string | null; path: string; kind: 'folder' | 'file' }[] {
  const parts = path.split('/');
  return [
    { name: null, path: '', kind: 'folder' },
    ...parts.map((name, index) => ({
      name,
      path: parts.slice(0, index + 1).join('/'),
      kind: index === parts.length - 1 ? ('file' as const) : ('folder' as const),
    })),
  ];
}

/** `src/pages` for `src/pages/Home.tsx`; `''` for a root file. */
export function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** Every path inside a folder (at any depth). */
export function pathsUnder(paths: Iterable<string>, folder: string): string[] {
  return [...paths].filter((path) => path.startsWith(`${folder}/`));
}

const NAME_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/** Why a new name can't be used, or null when it can. */
export function nameProblem(
  name: string,
  target: string,
  existing: ReadonlySet<string>,
  kind: 'file' | 'folder',
): string | null {
  if (!NAME_RE.test(name)) {
    return 'Use letters, digits, - and _ (dots only between them).';
  }
  const lower = target.toLowerCase();
  if (
    [...existing].some(
      (path) => path.toLowerCase() === lower || path.toLowerCase().startsWith(`${lower}/`),
    )
  ) {
    return `${name} already exists here.`;
  }
  const probe = kind === 'folder' ? `${target}/${FOLDER_KEEP_FILE}` : target;
  if (!isCodeFilePath(probe)) {
    return kind === 'folder'
      ? 'Folders go under src/ (or hold .md notes), at most 6 deep.'
      : 'Files go under src/ as .tsx, .ts, .css or .json; .md notes can go anywhere.';
  }
  return null;
}

/** A file name typed without an extension becomes a component (`Card` → `Card.tsx`). */
export function withDefaultExtension(name: string): string {
  return /\.(?:tsx|ts|css|json|md)$/.test(name) ? name : `${name}.tsx`;
}

/** What a new file starts with; a component file default-exports a component named after it. */
export function starterContent(path: string): string {
  const name = path.split('/').pop()!;
  const base = name.replace(/\..*$/, '');
  if (name.endsWith('.tsx')) {
    const component =
      base
        .split(/[^A-Za-z0-9]+/)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('')
        .replace(/^(\d)/, 'C$1') || 'Component';
    return `export default function ${component}() {\n  return <div />;\n}\n`;
  }
  if (name.endsWith('.ts')) {
    return 'export {};\n';
  }
  if (name.endsWith('.json')) {
    return '{}\n';
  }
  if (name.endsWith('.md')) {
    return `# ${base}\n`;
  }
  return '';
}

/** CE1.13: the lock folder key for a folder path (`src/sections` → `src/sections/`). */
export const folderLockKey = (folder: string) => `${folder}/`;

/** CE1.13: the lock that covers a file or folder (its own, or a locked folder above it), or null. Folder locks end
 * with `/` and cover everything inside. */
export function lockCovering(
  locks: readonly string[],
  target: { path: string; kind: 'file' | 'folder' },
): string | null {
  const key = target.kind === 'folder' ? folderLockKey(target.path) : target.path;
  let best: string | null = null;
  for (const lock of locks) {
    const covers = lock.endsWith('/') ? key.startsWith(lock) : lock === key;
    // The nearest lock wins (the entry's own, then the closest folder), so Unlock removes the right one.
    if (covers && (best === null || lock.length > best.length)) {
      best = lock;
    }
  }
  return best;
}

/** The lock list with `path` added or removed (a folder lock drops the locks inside it: they're covered). */
export function toggleLock(locks: readonly string[], key: string, lock: boolean): string[] {
  if (!lock) {
    return locks.filter((entry) => entry !== key);
  }
  const kept = key.endsWith('/') ? locks.filter((entry) => !entry.startsWith(key)) : [...locks];
  return kept.includes(key) ? kept : [...kept, key];
}
