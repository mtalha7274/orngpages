import { matchAppRoute, type SiteManifest } from '@repo/shared';

/** CLEAN-APPS-PLAN CL2.1: fired on `window` after the app shows another page in place (`detail.path`). The preview
 * reports it to the builder's address bar. */
export const APP_NAVIGATED_EVENT = 'orngpages:navigated';

/** The page the address points at, without a trailing slash. */
export function currentAppPath(): string {
  return location.pathname.replace(/\/+$/, '') || '/';
}

/** The address a click on a link should show in place, or null when the browser should follow it itself: another
 * site, a new tab, a download, a modified click, a same-page anchor, or a page the app doesn't render. */
export function appLinkTarget(event: MouseEvent, manifest: SiteManifest): URL | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return null;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return null;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin) return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (url.hash && path === currentAppPath() && url.search === location.search) return null;
  const match = matchAppRoute(manifest, path);
  return match?.page.render === 'app' ? url : null;
}
