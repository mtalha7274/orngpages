import { FOLDER_KEEP_FILE } from '@repo/shared';

/** Max path length (the template schema's). */
export const MAX_PATH_LENGTH = 300;

/**
 * MCP-SERVER-PLAN 6.1: the shape every path an outside app sends must have, before the code store's own rules
 * (managed files, `pathRefusal`, protected files, locks). Null when it's fine. Refuses traversal, absolute paths,
 * backslashes, empty, `.` and `..` segments, hidden segments (other than the folder keep file), percent-encoding
 * and control or invisible characters.
 */
export function mcpPathRefusal(path: string): string | null {
  if (typeof path !== 'string' || path.length === 0) return 'the path is empty';
  if (path.length > MAX_PATH_LENGTH) return `paths are at most ${MAX_PATH_LENGTH} characters`;
  // oxlint-disable-next-line no-control-regex -- control characters are what's refused
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/.test(path)) {
    return 'the path has control or invisible characters';
  }
  if (path.includes('\\')) return 'use forward slashes';
  if (path.includes('%')) return "paths can't be percent-encoded";
  if (path.startsWith('/')) return 'paths are relative to the project, without a leading slash';
  const parts = path.split('/');
  if (parts.some((part) => part === '')) return 'the path has an empty segment';
  if (parts.some((part) => part === '.' || part === '..'))
    return "paths can't contain . or .. segments";
  if (
    parts.some(
      (part, index) =>
        part.startsWith('.') && !(index === parts.length - 1 && part === FOLDER_KEEP_FILE),
    )
  ) {
    return "hidden files and folders (starting with .) aren't part of a site";
  }
  return null;
}
