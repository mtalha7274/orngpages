import { strToU8, type Zippable, zipSync } from 'fflate';

/**
 * CODE-EXPORT-PLAN CE3.1: the export as one zip with a single root folder (`<slug>/`). Fixed timestamps and sorted
 * entries, so the same tree gives the same bytes. Entry names are checked again here (zip-slip): relative, no `..`,
 * no backslashes, no empty or dot segments.
 */

/** 1 January 2026, 00:00 UTC (zip stores local DOS time; any fixed date works). */
const FIXED_MTIME = new Date(Date.UTC(2026, 0, 1));

const SAFE_SEGMENT = /^[A-Za-z0-9_@.-]+$/;

export function isSafeEntryName(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 400 &&
    !path.startsWith('/') &&
    path.split('/').every((part) => SAFE_SEGMENT.test(part) && part !== '.' && part !== '..')
  );
}

/** `My Pool Co!` → `my-pool-co` (the zip's root folder and file name). */
export function safeSlug(slug: string): string {
  return (
    slug
      .toLowerCase()
      .replaceAll(/[^a-z0-9-]+/g, '-')
      .replaceAll(/^-+|-+$/g, '')
      .slice(0, 60) || 'site'
  );
}

/** `<slug>-<YYYY-MM-DD>.zip`. */
export function exportFileName(slug: string, date: Date): string {
  return `${safeSlug(slug)}-${date.toISOString().slice(0, 10)}.zip`;
}

/** Text files compressed, images stored as they are (already compressed). */
export function zipTree(tree: ReadonlyMap<string, string | Uint8Array>, slug: string): Uint8Array {
  const root = safeSlug(slug);
  const entries: Zippable = {};
  for (const path of [...tree.keys()].toSorted()) {
    if (!isSafeEntryName(path)) {
      throw new Error(`Unsafe path in export: ${JSON.stringify(path)}`);
    }
    const content = tree.get(path)!;
    entries[`${root}/${path}`] =
      typeof content === 'string'
        ? [strToU8(content), { level: 6, mtime: FIXED_MTIME }]
        : [content, { level: 0, mtime: FIXED_MTIME }];
  }
  return zipSync(entries, { mtime: FIXED_MTIME });
}
