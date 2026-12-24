import { type SiteManifest, type SitePage, shareImageParams } from '@repo/shared';

/**
 * Pages with a parameter (`/c/:slug`) all get the same `app-shell.html`, and apps that preview a shared link read only
 * its head, without running the page. When such a page's `ogImage` uses its parameter (`…/cards/:slug.png`), the render
 * also writes a shell per page with a mark where each parameter goes, and the host fills in the address it was asked for.
 */
const FOLDER = 'app-shell';

/** Values that are safe as they are in a URL and in HTML. Any other address gets the plain shell. */
const VALUE = /^[A-Za-z0-9_-]{1,128}$/;

const mark = (name: string) => `__orngpages_${name}__`;

/** The pages to write a shell for: all of them once one needs it, so an address finds its page as in the browser. */
export function pagesWithShells(manifest: SiteManifest): SitePage[] {
  const pages = manifest.pages.filter((page) => page.render === 'app' && page.path.includes(':'));
  return pages.some((page) => shareImageParams(page).length > 0) ? pages : [];
}

export const shellFileFor = (page: SitePage): string => `${FOLDER}${page.path}.html`;

/** `:slug` → its mark, for the names the page's address has. */
export function markParams(page: SitePage, text: string): string {
  const names = new Set(page.path.split('/').filter((part) => part.startsWith(':')));
  return text.replaceAll(/:[a-zA-Z][a-zA-Z0-9]*/g, (name) =>
    names.has(name) ? mark(name.slice(1)) : name,
  );
}

export interface AddressShell {
  file: string;
  params: Record<string, string>;
}

/** The shell for an address (no trailing slash), or null when the site has none for it. */
export function addressShell(files: Iterable<string>, path: string): AddressShell | null {
  const actual = path.split('/');
  for (const file of files) {
    if (!file.startsWith(`${FOLDER}/`)) continue;
    const expected = file.slice(FOLDER.length, -'.html'.length).split('/');
    if (expected.length !== actual.length) continue;
    const params: Record<string, string> = {};
    const fits = expected.every((part, i) => {
      if (!part.startsWith(':')) return part === actual[i];
      params[part.slice(1)] = actual[i]!;
      return actual[i] !== '';
    });
    if (fits)
      return Object.values(params).every((value) => VALUE.test(value)) ? { file, params } : null;
  }
  return null;
}

export function fillShell(html: string, params: Record<string, string>): string {
  return Object.entries(params).reduce(
    (filled, [name, value]) => filled.replaceAll(mark(name), value),
    html,
  );
}
