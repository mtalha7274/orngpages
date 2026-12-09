import { isRouteErrorResponse } from 'react-router';

export function isNotFoundError(error: unknown): boolean {
  return isRouteErrorResponse(error) && error.status === 404;
}

/** A code file from an older release that is gone after a deploy (Chrome, Firefox and Safari word it differently, and
 * a missing file can come back as the HTML page). The tab was opened before the release. */
const STALE_BUILD_RE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|is not a valid JavaScript MIME type/i;

export function isStaleBuildError(error: unknown): boolean {
  return error instanceof Error && STALE_BUILD_RE.test(error.message);
}

const RELOADED_KEY = 'orngpages:stale-build-reload';

/** Reloads once to pick up the new release. False when it reloaded in the last minute (the file really is missing or
 * the network is down), so the error shows instead of a reload loop. */
export function reloadForNewRelease(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
