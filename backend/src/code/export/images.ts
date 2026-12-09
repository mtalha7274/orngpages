import { posix } from 'node:path';

/**
 * CODE-EXPORT-PLAN CE2.6: the photos a site's code uses, copied into the export (`public/images/`) so the site keeps
 * them after the project is gone. Only keys under this project's own folder (`assets/<projectId>/`) are read, straight
 * from storage, never over HTTP: the export can't be used to pull another project's files through us. Names are cut to
 * `[a-z0-9._-]`, so no zip entry can climb out of its folder. Pexels links stay links (their licence allows it).
 */

/** CE0.6: past this, every image stays a link and the dialog says so. */
export const EXPORT_IMAGE_LIMIT_BYTES = 200 * 1024 * 1024;
/** Where bundled images live, from the project root, and the URL path they're served at. */
export const EXPORT_IMAGES_DIR = 'public/images';

const escapeRe = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface ImageRef {
  /** The URL as written in the code. */
  url: string;
  /** Its storage key (`assets/<projectId>/<assetId>/<file>`), or null when it isn't this project's. */
  key: string | null;
}

/** The storage key behind an assets URL, when it's under this project's folder; null for anything else. */
export function ownAssetKey(rest: string, projectId: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (decoded.includes('\\') || decoded.includes('\0') || decoded.split('/').includes('..')) {
    return null;
  }
  const key = posix.normalize(decoded);
  const parts = key.split('/');
  // `assets/<projectId>/<assetId>/<file>`: exactly this shape, nothing deeper or shallower.
  return parts.length === 4 &&
    parts[0] === 'assets' &&
    parts[1] === projectId &&
    /^[\w-]+$/.test(parts[2]!) &&
    /^[\w-]+\.[a-z0-9]+$/i.test(parts[3]!)
    ? key
    : null;
}

/** Every distinct assets URL in the text files, sorted (determinism). */
export function findImageRefs(
  files: ReadonlyMap<string, string>,
  assetsBaseUrl: string,
  projectId: string,
): ImageRef[] {
  const base = assetsBaseUrl.replace(/\/+$/, '');
  const pattern = new RegExp(`${escapeRe(base)}/([^"'\`\\s)?#<>]+)`, 'g');
  const urls = new Map<string, string>();
  for (const content of files.values()) {
    for (const match of content.matchAll(pattern)) {
      urls.set(match[0], match[1]!);
    }
  }
  return [...urls]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([url, rest]) => ({ url, key: ownAssetKey(rest, projectId) }));
}

/** `assets/<project>/<asset>/hero.webp` → `<asset>-hero.webp`, in `[a-z0-9._-]` only. */
export function imageFileName(key: string): string {
  const [, , assetId, file] = key.split('/');
  const name = `${assetId}-${file}`
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, '-')
    .replaceAll(/\.{2,}/g, '.')
    .replace(/^[.-]+/, '');
  return name.slice(-120) || 'image';
}

/** Replaces each URL in every text file (longest first, so no URL is a prefix of another's replacement). */
export function rewriteUrls(
  files: Map<string, string>,
  replacements: ReadonlyMap<string, string>,
): void {
  if (replacements.size === 0) {
    return;
  }
  const urls = [...replacements.keys()].toSorted((a, b) => b.length - a.length);
  const pattern = new RegExp(urls.map(escapeRe).join('|'), 'g');
  for (const [path, content] of files) {
    if (content.includes('http')) {
      files.set(
        path,
        content.replaceAll(pattern, (url) => replacements.get(url) ?? url),
      );
    }
  }
}
