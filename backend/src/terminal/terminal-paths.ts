import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { mcpPathRefusal } from '../mcp/server/paths';

/** OS5.2: the rules files written at the folder's root for the owner's own AI. Never synced into the project. */
export const RULES_FILES = ['AGENTS.md', 'CLAUDE.md'] as const;

/** OS5.1: our own state in the folder (the sync's base, the last save's result, the references). Hidden, so a site
 * never contains it (the store refuses hidden paths). */
export const STATE_DIR = '.orngpages';

/** Folders a shell or a tool may create that are never part of a site. */
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build']);

const PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where project folders live: `TERMINAL_PROJECTS_DIR`, else `~/orngpages-projects`. Always absolute. */
export function projectsRoot(configured: string | undefined, home = homedir()): string {
  const dir = configured?.replace(/^~(?=$|\/)/, home) ?? join(home, 'orngpages-projects');
  return resolve(dir);
}

/**
 * OS5.1: a project's own folder, `<root>/<projectId>`. The id must be a UUID (so it can't name `..` or another
 * folder), and the result must sit directly under the root.
 */
export function projectFolder(root: string, projectId: string): string {
  if (!PROJECT_ID_RE.test(projectId)) {
    throw new Error('Not a project id.');
  }
  const base = resolve(root);
  const folder = resolve(base, projectId.toLowerCase());
  if (relative(base, folder) !== projectId.toLowerCase()) {
    throw new Error('A project folder must sit inside the projects folder.');
  }
  return folder;
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;

/** The file in a project's folder naming the project it belongs to (folders are named after the project's address). */
const OWNER_FILE = `${STATE_DIR}/project-id`;

/** `<root>/<name>`, for a folder name that is a project's address (slug). */
export function namedFolder(root: string, name: string): string {
  if (!SLUG_RE.test(name)) throw new Error('Not a project address.');
  const base = resolve(root);
  const folder = resolve(base, name);
  if (relative(base, folder) !== name) {
    throw new Error('A project folder must sit inside the projects folder.');
  }
  return folder;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function ownerOf(folder: string): Promise<string | null> {
  return (await readFile(join(folder, OWNER_FILE), 'utf8').catch(() => '')).trim() || null;
}

/**
 * OS5.1 (2026-12-10): a project's folder, named after its address (`<root>/petal-field`) so the owner can tell their
 * projects apart. A folder it had before (named by its id, or by an address it has since changed) is moved there; a
 * folder by that name that belongs to another project (a deleted one's) is left alone, and this one gets
 * `<address>-<first 8 of its id>`. The folder is marked with the project's id.
 */
export async function locateProjectFolder(
  root: string,
  projectId: string,
  slug: string,
  /** False while a shell works in the folder: it keeps its old name (its programs know that path) until next time. */
  options: { move?: boolean } = {},
): Promise<string> {
  const base = resolve(root);
  let target = namedFolder(base, slug);
  const owner = (await exists(target)) ? await ownerOf(target) : null;
  if (owner !== null && owner !== projectId) {
    target = namedFolder(base, `${slug}-${projectId.slice(0, 8).toLowerCase()}`);
  }
  if (!(await exists(target))) {
    const byId = projectFolder(base, projectId);
    let previous: string | null = (await exists(byId)) ? byId : null;
    if (!previous) {
      const names = await readdir(base).catch(() => [] as string[]);
      const owners = await Promise.all(names.map((name) => ownerOf(join(base, name))));
      const index = owners.indexOf(projectId);
      if (index !== -1) previous = join(base, names[index]!);
    }
    if (previous) {
      if (options.move === false) return previous;
      await rename(previous, target);
    }
  }
  return target;
}

/** Marks a project's folder as its own (`locateProjectFolder` finds it again after an address change). */
export async function markProjectFolder(folder: string, projectId: string): Promise<void> {
  await writeFile(join(folder, OWNER_FILE), `${projectId}\n`, 'utf8');
}

/** A path inside the folder, from a project path; throws when it would leave the folder. */
export function insideFolder(folder: string, path: string): string {
  if (isAbsolute(path)) {
    throw new Error(`${path} is not relative.`);
  }
  const full = resolve(folder, path);
  const rel = relative(folder, full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`${path} leaves the project folder.`);
  }
  return full;
}

/** A file on disk as a project path (forward slashes), or null for one outside the folder. */
export function toProjectPath(folder: string, full: string): string | null {
  const rel = relative(folder, full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/**
 * OS5.1: whether a file in the folder is part of the site, so the watcher saves it. Hidden files and folders (our
 * state, `.git`, `.claude`), the rules files at the root and tool folders are left alone; the rest follows the same
 * path rules as an outside AI's writes (MCP), so a CLI can't save what an MCP client couldn't.
 */
export function isSyncedPath(path: string): boolean {
  if ((RULES_FILES as readonly string[]).includes(path)) return false;
  const parts = path.split('/');
  if (parts.some((part) => IGNORED_DIRS.has(part))) return false;
  return mcpPathRefusal(path) === null;
}

/** Whether a folder found while scanning can hold site files (skips hidden and tool folders without reading them). */
export function isScannedDir(name: string): boolean {
  return !name.startsWith('.') && !IGNORED_DIRS.has(name);
}
