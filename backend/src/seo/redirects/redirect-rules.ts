/** ANALYTICS-SEO-PLAN AS1.7: the rules for a site's redirects, kept free of the database so they're easy to test. */

/** Most redirects a site keeps; the oldest go first. */
export const MAX_SITE_REDIRECTS = 200;

export interface Redirect {
  fromPath: string;
  toPath: string;
}

export interface StoredRedirect extends Redirect {
  reason: string;
  createdAt: Date;
}

interface PageRef {
  path: string;
  file: string;
}

function pagesOf(siteJson: string | null): PageRef[] | null {
  if (siteJson === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(siteJson) as { pages?: unknown };
    if (!Array.isArray(parsed.pages)) {
      return null;
    }
    return parsed.pages.flatMap((page: unknown) => {
      const { path, file } = (page ?? {}) as { path?: unknown; file?: unknown };
      // Routes with parameters (`/profile/:id`) have no single old address to send anywhere.
      return typeof path === 'string' && typeof file === 'string' && !path.includes(':')
        ? [{ path, file }]
        : [];
    });
  } catch {
    return null;
  }
}

/** The page paths in a `site.json` text (empty when it doesn't parse). */
export function pagePaths(siteJson: string | null): string[] {
  return (pagesOf(siteJson) ?? []).map((page) => page.path);
}

/**
 * Pages whose address changed in one `site.json` save. A page that kept its file under a new path is a rename. When
 * exactly one page left and one arrived without a file match (the file was renamed too, or the page was replaced),
 * that's treated as a rename as well: sending the old address to the new page beats a 404.
 */
export function pageRenames(before: string | null, after: string | null): Redirect[] {
  const old = pagesOf(before);
  const next = pagesOf(after);
  if (!old || !next) {
    return [];
  }
  const oldPaths = new Set(old.map((page) => page.path));
  const nextPaths = new Set(next.map((page) => page.path));
  const left = old.filter((page) => !nextPaths.has(page.path));
  const arrived = next.filter((page) => !oldPaths.has(page.path));
  const renames: Redirect[] = [];
  const unmatched: PageRef[] = [];
  for (const page of left) {
    const index = arrived.findIndex((candidate) => candidate.file === page.file);
    if (index === -1) {
      unmatched.push(page);
      continue;
    }
    renames.push({ fromPath: page.path, toPath: arrived[index]!.path });
    arrived.splice(index, 1);
  }
  if (unmatched.length === 1 && arrived.length === 1) {
    renames.push({ fromPath: unmatched[0]!.path, toPath: arrived[0]!.path });
  }
  return renames;
}

/** Record pages (products, posts) whose address changed between two renders, matched by record id. */
export function recordMoves(
  before: Record<string, string> | undefined,
  after: Record<string, string>,
): Redirect[] {
  if (!before) {
    return [];
  }
  const pathById = new Map(Object.entries(after).map(([path, id]) => [id, path]));
  return Object.entries(before).flatMap(([path, id]) => {
    const now = pathById.get(id);
    return now && now !== path && !(path in after) ? [{ fromPath: path, toPath: now }] : [];
  });
}

/**
 * The site's redirects after adding some. In order: a redirect whose old address is a real page again is dropped
 * (the page wins), each new one points straight at the final address (`a → b` then `b → c` makes `a → c`, one hop),
 * loops and self-redirects are dropped, and only the newest `MAX_SITE_REDIRECTS` are kept.
 */
export function mergeRedirects(
  existing: StoredRedirect[],
  added: (Redirect & { reason: string })[],
  livePaths: Iterable<string>,
  now = new Date(),
): StoredRedirect[] {
  const live = new Set(livePaths);
  let list = existing.filter((redirect) => !live.has(redirect.fromPath));
  for (const redirect of added) {
    if (live.has(redirect.fromPath)) {
      continue;
    }
    const onward = list.find((other) => other.fromPath === redirect.toPath);
    const toPath = onward ? onward.toPath : redirect.toPath;
    if (toPath === redirect.fromPath) {
      continue;
    }
    list = list
      .filter((other) => other.fromPath !== redirect.fromPath)
      .map((other) =>
        other.toPath === redirect.fromPath ? Object.assign({}, other, { toPath }) : other,
      )
      .filter((other) => other.fromPath !== other.toPath);
    list.push({ fromPath: redirect.fromPath, toPath, reason: redirect.reason, createdAt: now });
  }
  return list
    .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .slice(-MAX_SITE_REDIRECTS);
}

/** Whether `toPath` would be another redirect or a loop for an owner-added redirect (AS1.7.6). */
export function redirectLoops(existing: Redirect[], redirect: Redirect): boolean {
  if (redirect.fromPath === redirect.toPath) {
    return true;
  }
  const seen = new Set([redirect.fromPath]);
  let at = redirect.toPath;
  for (let hops = 0; hops <= MAX_SITE_REDIRECTS; hops += 1) {
    if (seen.has(at)) {
      return true;
    }
    seen.add(at);
    const next = existing.find((other) => other.fromPath === at);
    if (!next) {
      return false;
    }
    at = next.toPath;
  }
  return true;
}
