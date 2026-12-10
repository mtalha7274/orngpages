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
