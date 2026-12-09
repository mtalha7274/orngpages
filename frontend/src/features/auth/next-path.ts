const FALLBACK_PATH = '/';
const PROBE_ORIGIN = 'https://app.invalid';

/** Only same-origin paths are allowed as post-login destinations (prevents open redirects). */
export function sanitizeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return FALLBACK_PATH;
  }
  try {
    const url = new URL(next, PROBE_ORIGIN);
    return url.origin === PROBE_ORIGIN ? `${url.pathname}${url.search}${url.hash}` : FALLBACK_PATH;
  } catch {
    return FALLBACK_PATH;
  }
}

/** `/login?next=<current path>` so the owner returns to where they were after signing in. */
export function loginPathFor({
  pathname,
  search,
  hash,
}: {
  pathname: string;
  search: string;
  hash: string;
}): string {
  const current = `${pathname}${search}${hash}`;
  return current === FALLBACK_PATH ? '/login' : `/login?next=${encodeURIComponent(current)}`;
}
