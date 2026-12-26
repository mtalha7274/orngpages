import {
  FOLDER_KEEP_FILE,
  isCodeFilePath,
  isGeneratedCodePath,
  isManagedPath,
  PRODUCT_NAME,
} from '@repo/shared';
import { isBackendFilePath, isBackendPlatformPath } from '@repo/shared/backend';

/**
 * GC11.2: what a path in the repo is to the project. An allowlist: only `code` and `image` ever come in, so nothing a
 * commit names can reach another folder, a workflow or a secret. `ignored` ones are named to the owner with a reason;
 * `other` is the repo's own business (LICENSE, CNAME, .github/) and stays there, unread and unmentioned.
 */
export type RepoPathKind =
  { kind: 'code' } | { kind: 'image' } | { kind: 'ignored'; reason: string } | { kind: 'other' };

export const REPO_IMAGES_DIR = 'public/images/';

/** The export writes these itself on every push (`export-tree.ts`), so an edit there can't last. */
const GENERATED_FILES = new Set([
  'README.md',
  '.gitignore',
  '.env.example',
  '.nvmrc',
  'netlify.toml',
  'public/_headers',
  'public/favicon.svg',
  'scripts/prerender.mjs',
]);
const IMAGE_NAME_RE = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/){0,4}[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif|avif|heic|svg|bmp|tiff?|ico)$/i;

const GENERATED_REASON = `${PRODUCT_NAME} writes this file, so changes to it aren't kept`;

const ignored = (reason: string): RepoPathKind => ({ kind: 'ignored', reason });

export function repoPathKind(path: string, supabase: boolean): RepoPathKind {
  const parts = path.split('/');
  // Git can't hold these, but a tree read from the network is checked all the same.
  if (parts.some((part) => part === '' || part === '.' || part === '..') || path.includes('\\')) {
    return { kind: 'other' };
  }
  if (isManagedPath(path) || isGeneratedCodePath(path) || GENERATED_FILES.has(path)) {
    return ignored(GENERATED_REASON);
  }
  if (parts.some((part) => /^\.env(?:\.|$)/i.test(part))) {
    return ignored('files with keys never come in; keep keys on the Secrets page');
  }
  if (parts[0]!.startsWith('.git') || parts.includes('node_modules') || parts[0] === 'dist') {
    return { kind: 'other' };
  }
  if (parts.at(-1) === FOLDER_KEEP_FILE) return { kind: 'other' };
  if (path.startsWith(REPO_IMAGES_DIR)) {
    return IMAGE_NAME_RE.test(path.slice(REPO_IMAGES_DIR.length))
      ? { kind: 'image' }
      : ignored('image names may only have letters, numbers, dots, dashes and underscores');
  }
  if (path === 'app/data.json') return ignored(`${PRODUCT_NAME} sets this file`);
  // EB3.1: written by the platform, following the owner's database.
  if (path.startsWith('supabase/migrations/')) {
    return ignored('database changes are made by your connected AI, never from a file');
  }
  if (isBackendPlatformPath(path)) return ignored(GENERATED_REASON);
  if (!supabase && isBackendFilePath(path)) {
    return ignored('connect Supabase to this project first');
  }
  if (isCodeFilePath(path)) return { kind: 'code' };
  if (parts[0] === 'src') {
    return ignored('only .tsx, .ts, .css, .json and .md files in src/ can come in');
  }
  if (parts[0] === 'app' || parts[0] === 'supabase') {
    return ignored("a site can't have this file here");
  }
  if (parts[0] === 'public' && IMAGE_EXTENSION_RE.test(path)) {
    return ignored('put images in public/images/ so they come in');
  }
  return { kind: 'other' };
}

/** True when our own export wrote this path rather than the owner: differences there never cause a push. */
export function isOwnerRepoPath(path: string, supabase: boolean): boolean {
  const { kind } = repoPathKind(path, supabase);
  return kind === 'code' || kind === 'image';
}
