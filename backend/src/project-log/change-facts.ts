import {
  LAYOUT_PATH,
  SITE_MANIFEST_PATH,
  SiteManifestSchema,
  STYLES_PATH,
  THEME_PATH,
} from '@repo/shared';
import { type ChangeFacts, partName } from '@repo/shared/mcp';

/** One file a saved change touched (a `code_versions` row's `files`). */
export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
}

interface PageRef {
  path: string;
  title: string;
  file: string;
}

function pagesOf(source: string | null | undefined): PageRef[] | null {
  if (!source) return null;
  try {
    return SiteManifestSchema.parse(JSON.parse(source)).pages.map((page) => ({
      path: page.path,
      title: page.title,
      file: page.file,
    }));
  } catch {
    return null;
  }
}

const EXTENSIONS = ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts'];

/** The site's own files a file imports directly (`./sections/Hero` → `src/sections/Hero.tsx`). */
function importsOf(file: string, source: string, files: ReadonlyMap<string, string>): string[] {
  const dir = file.split('/').slice(0, -1);
  const found: string[] = [];
  for (const match of source.matchAll(/(?:from\s+|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const parts = [...dir];
    for (const piece of match[1]!.split('/')) {
      if (piece === '..') parts.pop();
      else if (piece !== '.') parts.push(piece);
    }
    const base = parts.join('/');
    const hit = EXTENSIONS.map((ext) => base + ext).find((path) => files.has(path));
    if (hit) found.push(hit);
  }
  return found;
}

/** A file's own name as a part's name: `src/sections/PricingPlans.tsx` → "Pricing plans". */
function partOf(path: string): string {
  const file = path.split('/').pop() ?? path;
  const name = file.replace(/\.[a-z]+$/i, '');
  return partName(name === 'index' ? (path.split('/').at(-2) ?? name) : name);
}

/**
 * MCP-FIRST-PLAN MF11.6: what one saved change touched, in the site's own terms, from its files (before and after)
 * and the site as it is now. A page's own file changes the page; a file a page imports changes that part of it; a file
 * the layout imports is the header or footer. No model, and nothing fails: an unreadable `site.json` leaves only the
 * site-wide parts and a count.
 */
export function changeFacts(
  changes: readonly FileChange[],
  files: ReadonlyMap<string, string>,
): ChangeFacts {
  const manifestChange = changes.find((change) => change.path === SITE_MANIFEST_PATH);
  const after = pagesOf(files.get(SITE_MANIFEST_PATH)) ?? [];
  const before = manifestChange ? (pagesOf(manifestChange.before) ?? after) : after;
  const beforePaths = new Set(before.map((page) => page.path));
  const afterPaths = new Set(after.map((page) => page.path));
  const added = after.filter((page) => !beforePaths.has(page.path));
  const removed = before.filter((page) => !afterPaths.has(page.path));
  const skip = new Set([...added, ...removed].map((page) => page.path));

  const pageByFile = new Map(after.map((page) => [page.file, page]));
  /** Each imported file, and the pages (or the layout) that import it. */
  const importers = new Map<string, Set<PageRef | 'layout'>>();
  const note = (from: string, by: PageRef | 'layout') => {
    const source = files.get(from);
    if (!source) return;
    for (const path of importsOf(from, source, files)) {
      const set = importers.get(path) ?? new Set();
      set.add(by);
      importers.set(path, set);
    }
  };
  for (const page of after) note(page.file, page);
  note(LAYOUT_PATH, 'layout');

  const pages = new Map<string, { page: PageRef; parts: Set<string>; whole: boolean }>();
  const touch = (page: PageRef, part: string | null) => {
    if (skip.has(page.path)) return;
    const known = pages.get(page.path) ?? { page, parts: new Set<string>(), whole: false };
    if (part) known.parts.add(part);
    else known.whole = true;
    pages.set(page.path, known);
  };
  const facts: ChangeFacts = {};
  let other = 0;
  for (const change of changes) {
    const { path } = change;
    if (path === SITE_MANIFEST_PATH) continue;
    if (path === THEME_PATH) facts.theme = true;
    else if (path === STYLES_PATH || path.endsWith('.css')) facts.styles = true;
    else if (path === LAYOUT_PATH) facts.layout = true;
    else if (/^app\/[^/]+\.json$/.test(path)) facts.data = true;
    else if (pageByFile.has(path)) touch(pageByFile.get(path)!, null);
    else if (before.some((page) => page.file === path && skip.has(page.path))) continue;
    else if (importers.has(path)) {
      for (const by of importers.get(path)!) {
        if (by === 'layout') facts.layout = true;
        else touch(by, partOf(path));
      }
    } else other += 1;
  }
  if (pages.size > 0) {
    facts.pages = [...pages.values()].map(({ page, parts, whole }) => {
      const entry: NonNullable<ChangeFacts['pages']>[number] = {
        path: page.path,
        title: page.title,
      };
      if (!whole && parts.size > 0) entry.parts = [...parts];
      return entry;
    });
  }
  if (added.length > 0) facts.added = added.map(({ path, title }) => ({ path, title }));
  if (removed.length > 0) facts.removed = removed.map(({ path, title }) => ({ path, title }));
  if (other > 0) facts.other = other;
  return facts;
}
