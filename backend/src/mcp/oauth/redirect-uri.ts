/** RFC 8252 §7.3: loopback hosts a native app listens on, on any port. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Schemes that run or read something in the browser itself: never a place to send a code. */
const UNSAFE_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
  'about:',
  'blob:',
  'ftp:',
  'ws:',
  'wss:',
]);

function parse(uri: string): URL | null {
  // oxlint-disable-next-line no-control-regex -- a redirect URI with control characters is refused
  if (uri.length > 2_000 || /[\s\u0000-\u001f]/.test(uri)) return null;
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

function isLoopback(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
}

/**
 * OPEN-SOURCE-PLAN OS0.7: a `*.localhost` name is this computer too (RFC 6761 §6.3; browsers never look it up), where a
 * self-hosted trial runs without certificates (`http://orngpages.localhost`). Exact matches only, unlike loopback.
 */
function isLocalName(url: URL): boolean {
  return url.protocol === 'http:' && url.hostname.endsWith('.localhost');
}

/**
 * MCP-SERVER-PLAN 4.2: a redirect URI an app may register. HTTPS anywhere, HTTP only on loopback (or a
 * `*.localhost` name), or an app's own
 * scheme (`cursor://…`, RFC 8252 §7.1). Never a fragment, credentials, or a scheme that runs in the browser.
 */
export function redirectUriRefusal(uri: string): string | null {
  const url = parse(uri);
  if (!url) return 'is not a valid address';
  if (url.hash || uri.includes('#')) return 'has a fragment';
  if (url.username || url.password) return 'carries credentials';
  if (UNSAFE_SCHEMES.has(url.protocol)) return `uses the ${url.protocol} scheme`;
  if (url.protocol === 'https:') return url.hostname ? null : 'has no host';
  if (url.protocol === 'http:')
    return isLoopback(url) || isLocalName(url)
      ? null
      : 'uses http on a host that is not this computer';
  // A private-use scheme: letters, digits, + . - (RFC 3986), at least two characters.
  return /^[a-z][a-z0-9+.-]+:$/.test(url.protocol) ? null : 'uses an unknown scheme';
}

/**
 * MCP-SERVER-PLAN 4.2: whether `requested` is one of the app's `registered` redirect URIs. Exact string match, except a
 * loopback URI matches a registered loopback URI on any port (RFC 8252 §7.3) with the same path and query.
 */
export function redirectUriMatches(registered: readonly string[], requested: string): boolean {
  if (redirectUriRefusal(requested)) return false;
  if (registered.includes(requested)) return true;
  const asked = parse(requested);
  if (!asked || !isLoopback(asked)) return false;
  return registered.some((uri) => {
    const known = parse(uri);
    return (
      known !== null &&
      isLoopback(known) &&
      known.pathname === asked.pathname &&
      known.search === asked.search
    );
  });
}
