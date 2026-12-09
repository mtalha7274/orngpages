/**
 * CODE-EXPORT-PLAN CE1.4 / CE1.21: what `GET /projects/:projectId/code` answers. The tree lists what the download holds,
 * with sizes and content hashes but no contents; each file's content is fetched on its own
 * (`GET …/code/file?path=`) and cached by hash, so a refetch after every AI change costs a few kilobytes.
 */

export interface CodeTreeEntryDto {
  path: string;
  /** UTF-8 bytes; null for a photo from storage (not read for the tree). */
  size: number | null;
  /** The content's hash: a file's content never changes under the same hash. */
  hash: string;
  /** Generated from `site.json` (the scaffold); read-only, lock icon. */
  managed?: boolean;
  /** Made by the export (`orngpages/`, `src/orngpages/`, the README, deploy files); read-only. */
  generated?: boolean;
  /** Can't be deleted, renamed or moved. */
  protected?: boolean;
  /** A page file `site.json` lists: remove the page instead of the file. */
  page?: boolean;
  /** An image: shown as a thumbnail. `url` for a photo from storage; an SVG's own content otherwise. */
  image?: { url: string | null };
  /** Where the download puts this file when it's somewhere else (`README.md` → `docs/README.md`). */
  exportPath?: string;
  /** The download changes this file slightly (image links to `public/images/`, the Tailwind import). */
  exportChanged?: boolean;
}

/** `GET …/code/file?path=`: one file's content (owner files as saved; generated files as the download has them). */
export interface CodeFileContentDto {
  path: string;
  hash: string;
  content: string;
}

/** Folders the export generates; owners can't save files in them (refused by the API too). */
export const GENERATED_CODE_DIRS = ['orngpages/', 'src/orngpages/'] as const;
/** Single files the export generates that would otherwise be valid owner paths. */
export const GENERATED_CODE_FILES = ['src/entry-server.tsx'] as const;

/** A path the download fills itself, so an owner's file there would be overwritten (CE1.4). */
export function isGeneratedCodePath(path: string): boolean {
  return (
    GENERATED_CODE_DIRS.some((dir) => path.startsWith(dir)) ||
    (GENERATED_CODE_FILES as readonly string[]).includes(path)
  );
}
