import type { CodeDiagnostic } from '@repo/shared';

/**
 * BUILD-REVIEW (J12 mistake `foreign-image`): a model writes a portrait from randomuser.me or a placeholder service into
 * page code. Live sites only load images from this site's own uploads and Pexels (the `img-src` of `site-host/csp.ts`),
 * so such an image shows in the preview and is broken once published. A model's write holds the file back with one
 * instruction instead; links the file already had stay as they were.
 */

const CODE_FILE_RE = /\.(?:tsx?|css)$/;
const URL_RE = /https?:\/\/[^\s'"`)<>{}\\]+/g;
const IMAGE_PATH_RE = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|ico)(?:[?#]|$)/i;
/** Hosts that only serve pictures (portraits, placeholders, stock), so any link to them is an image. */
const IMAGE_SERVICE_RE =
  /(?:^|\.)(?:randomuser\.me|pravatar\.cc|picsum\.photos|placehold\.co|placehold\.it|placeholder\.com|placekitten\.com|placebear\.com|loremflickr\.com|dummyimage\.com|ui-avatars\.com|robohash\.org|dicebear\.com|unsplash\.com|pixabay\.com|imgur\.com|thispersondoesnotexist\.com|fakeimg\.pl)$/i;
/** Where the text before a link shows it's used as an image. */
const IMAGE_CONTEXT_RE =
  /(?:src(?:Set)?\s*=\s*\{?\s*|url\(\s*|(?:image|photo|avatar|picture|img)\w*\s*[:=]\s*)['"`]?$/i;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let index = source.indexOf('\n'); index !== -1 && index < offset;) {
    line += 1;
    index = source.indexOf('\n', index + 1);
  }
  return line;
}

/**
 * Images on other sites in the changed code files: one diagnostic per new link (not in the saved version of the file).
 * `allowedHosts` are the hosts live sites load images from.
 */
export function foreignImageProblems(
  current: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
  allowedHosts: readonly string[],
): CodeDiagnostic[] {
  const allowed = new Set(allowedHosts.map((host) => host.toLowerCase()));
  const problems: CodeDiagnostic[] = [];
  for (const [path, source] of next) {
    const before = current.get(path);
    if (!CODE_FILE_RE.test(path) || before === source) {
      continue;
    }
    for (const match of source.matchAll(URL_RE)) {
      const url = match[0];
      const host = hostOf(url);
      if (!host || allowed.has(host) || before?.includes(url)) {
        continue;
      }
      const image =
        IMAGE_PATH_RE.test(url) ||
        IMAGE_SERVICE_RE.test(host) ||
        IMAGE_CONTEXT_RE.test(source.slice(Math.max(0, match.index - 40), match.index));
      if (!image) {
        continue;
      }
      problems.push({
        file: path,
        line: lineOf(source, match.index),
        column: null,
        message: `${url} is an image on another site (${host}). Published sites only load this site's own images and Pexels photos, so it would be broken there: use a photo from search_stock_photos (images.pexels.com) or one of the owner's images, or leave the image out.`,
      });
    }
  }
  return problems;
}
