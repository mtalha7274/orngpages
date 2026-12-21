import { createHash } from 'node:crypto';
import {
  type CodeTreeEntryDto,
  FOLDER_KEEP_FILE,
  isCodeFilePath,
  isGeneratedCodePath,
  isManagedPath,
  isProtectedPath,
} from '@repo/shared';
import { backendModeOf, isBackendPlatformPath } from '@repo/shared/backend';
import { README_PATH } from './scaffold';

/**
 * CODE-EXPORT-PLAN CE1.4 / CE1.21: the Code view's tree, built from the owner's files and the export (`exportTree`), so
 * it lists what the download holds. Owner files keep their saved paths and contents (that's what the owner edits);
 * everything the export makes is read-only. Contents stay on the server; the tree carries hashes.
 */

/** Bumped when the tree's shape changes: part of the ETag. */
export const CODE_TREE_FORMAT = 1;

/** Where the download puts the owner's README (its own README explains how to run the project). */
export const EXPORT_README_PATH = 'docs/README.md';

const IMAGE_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

export function contentHash(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 24);
}

const byteSize = (content: string) => Buffer.byteLength(content, 'utf8');

export interface CodeTreeView {
  entries: CodeTreeEntryDto[];
  /** Path → text for every entry that has text (owner files as saved, generated files as exported). */
  contents: Map<string, string>;
  /** Hash of the entries: changes whenever anything in the tree does. */
  hash: string;
  /** The export couldn't be made: only the saved files are listed (not cached). */
  partial?: boolean;
}

/** An owner file the export copies (the same paths the export's own filter keeps, minus generated paths). */
const isOwnerPath = (path: string) =>
  isCodeFilePath(path) &&
  !path.endsWith(FOLDER_KEEP_FILE) &&
  !isManagedPath(path) &&
  !isGeneratedCodePath(path);

/**
 * The tree. `exported` is the export's files (null when it couldn't be made: then the saved files only, as before);
 * `imageUrl` turns an exported image's bytes into the address to show it from (the tree never reads photos).
 */
export function buildTreeView(
  files: ReadonlyMap<string, string>,
  exported: ReadonlyMap<string, string | Uint8Array> | null,
  options: { pageFiles: readonly string[]; imageUrl?: (data: Uint8Array) => string | null },
): CodeTreeView {
  const entries: CodeTreeEntryDto[] = [];
  const contents = new Map<string, string>();
  const ownReadme = files.has(README_PATH);
  const supabase = backendModeOf(files) === 'supabase';

  for (const [path, content] of files) {
    const keep = path.endsWith(`/${FOLDER_KEEP_FILE}`);
    // Without an export, the saved scaffold stands in for it (read-only, as before).
    const owner = keep || isOwnerPath(path) || (exported === null && isCodeFilePath(path));
    if (!owner) {
      continue;
    }
    const entry: CodeTreeEntryDto = { path, size: byteSize(content), hash: contentHash(content) };
    if (isManagedPath(path)) {
      entry.managed = true;
    }
    // EXTERNAL-BACKEND-PLAN EB3.1: written by the platform, following the owner's Supabase.
    if (supabase && isBackendPlatformPath(path)) {
      entry.managed = true;
      entry.protected = true;
    }
    if (isProtectedPath(path, options.pageFiles)) {
      entry.protected = true;
    }
    if (options.pageFiles.includes(path)) {
      entry.page = true;
    }
    if (exported && !keep) {
      const exportPath = path === README_PATH ? EXPORT_README_PATH : path;
      if (exportPath !== path) {
        entry.exportPath = exportPath;
      }
      const there = exported.get(exportPath);
      if (typeof there === 'string' && there !== content) {
        entry.exportChanged = true;
      }
    }
    if (IMAGE_RE.test(path)) {
      entry.image = { url: null };
    }
    entries.push(entry);
    contents.set(path, content);
  }

  for (const [path, data] of exported ?? []) {
    if (isOwnerPath(path) && files.has(path)) {
      continue; // Listed above with the saved content.
    }
    // The owner's README sits at README.md in the tree (the download moves it to docs/ and writes its own).
    if (ownReadme && (path === EXPORT_README_PATH || path === README_PATH)) {
      continue;
    }
    const managed = isManagedPath(path);
    if (typeof data === 'string') {
      entries.push({
        path,
        size: byteSize(data),
        hash: contentHash(data),
        ...(managed ? { managed: true, protected: true } : { generated: true }),
        ...(IMAGE_RE.test(path) ? { image: { url: null } } : {}),
      });
      contents.set(path, data);
    } else {
      entries.push({
        path,
        size: null,
        hash: contentHash(data),
        generated: true,
        image: { url: options.imageUrl?.(data) ?? null },
      });
    }
  }

  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    entries,
    contents,
    hash: contentHash(JSON.stringify(entries)),
    ...(exported === null ? { partial: true } : {}),
  };
}

/** The tree's ETag: the entries plus what the request adds (locks, the plan), quoted as HTTP wants. */
export function treeEtag(
  view: CodeTreeView,
  meta: { contentVersion: number; lockedPaths: readonly string[]; canEdit: boolean },
): string {
  return `"${contentHash(
    [
      CODE_TREE_FORMAT,
      view.hash,
      meta.contentVersion,
      meta.canEdit ? 1 : 0,
      ...meta.lockedPaths,
    ].join('\n'),
  )}"`;
}

/** True when an `If-None-Match` header names this ETag (a list, or `*`; weak prefixes ignored). */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) {
    return false;
  }
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .some((part) => part === '*' || part === etag);
}
