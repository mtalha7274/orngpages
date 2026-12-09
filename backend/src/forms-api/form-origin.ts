import { normalizeFormOrigin } from '@repo/shared';

/**
 * CODE-EXPORT-PLAN CE4.2, CE4.3: where an outside post came from, and where the visitor goes next. Pure functions;
 * every redirect target is rebuilt on the post's allowed origin, so none can lead to another site (no open redirect).
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const BASE_PATH = /^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/;

/** The post's origin, normalised: the `Origin` header, else the `Referer`'s origin (a browser that left `Origin` out). */
export function requestOrigin(headers: {
  origin?: string | string[];
  referer?: string | string[];
}): string | null {
  const origin = typeof headers.origin === 'string' ? headers.origin : undefined;
  if (origin && origin !== 'null') {
    const result = normalizeFormOrigin(origin);
    return result.ok ? result.origin : null;
  }
  const referer = typeof headers.referer === 'string' ? headers.referer : undefined;
  if (referer) {
    try {
      const result = normalizeFormOrigin(new URL(referer).origin);
      return result.ok ? result.origin : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Our own hosts (`platformDomains` and their subdomains) can't be outside sites. `localhost` always can, for a
 * download tried locally. */
export function isPlatformOrigin(origin: string, platformDomains: string[]): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return true;
  }
  if (LOCAL_HOSTS.has(host)) {
    return false;
  }
  return platformDomains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * CE4.3: the page the form was on. `_return` is a path (`/contact`, what the kit writes without script) or a full
 * URL on the same origin; anything else, or nothing, is the origin's home page.
 */
export function returnUrl(origin: string, raw: unknown): string {
  if (typeof raw === 'string' && raw.length > 0 && raw.length <= 2000) {
    try {
      const url = raw.startsWith('/') ? new URL(raw, origin) : new URL(raw);
      if (sameOrigin(url, origin)) {
        url.hash = '';
        url.username = '';
        url.password = '';
        url.searchParams.delete('form_error');
        return url.toString();
      }
    } catch {
      // Falls through to the home page.
    }
  }
  return `${origin}/`;
}

/** CE4.3: the exported site's own thank-you page, under its base path on a sub-path host (GitHub Pages, CE2.9). */
export function thanksUrl(origin: string, base: unknown): string {
  const prefix =
    typeof base === 'string' &&
    base.length <= 200 &&
    BASE_PATH.test(base) &&
    !/\/\.\.?(?:\/|$)/.test(base)
      ? base
      : '';
  return `${origin}${prefix}/thank-you`;
}

/** `?form_error=<code>` on a URL that `returnUrl` built. */
export function withFormError(url: string, code: string): string {
  const next = new URL(url);
  next.searchParams.set('form_error', code);
  return next.toString();
}

function sameOrigin(url: URL, origin: string): boolean {
  const normalized = normalizeFormOrigin(url.origin);
  return normalized.ok && normalized.origin === origin;
}
