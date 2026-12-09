/**
 * CODE-EXPORT-PLAN CE4.2: the sites an exported lead form may post from. One normaliser for the Settings card, the
 * API that saves the list, and the endpoint that compares a post's `Origin` with it, so all three agree exactly.
 */

/** The WHATWG URL parser (Node and browsers); this package's TS lib has no DOM types. It lowercases, punycodes and
 * drops default ports, which the normaliser relies on. */
interface ParsedUrl {
  protocol: string;
  hostname: string;
  port: string;
  username: string;
  password: string;
}
declare const URL: new (input: string) => ParsedUrl;

export type FormOriginResult = { ok: true; origin: string } | { ok: false; message: string };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * `https://www.Example.com/contact` → `https://www.example.com`. Lowercase scheme and host, IDNs as punycode, default
 * ports dropped, no path, no trailing dot. `https://` only, plus `http://localhost:<port>` and
 * `http://127.0.0.1:<port>` for trying a download locally. No wildcards, IP addresses or credentials. A missing
 * scheme means `https://`.
 */
export function normalizeFormOrigin(raw: string): FormOriginResult {
  const value = raw.trim();
  if (!value) {
    return { ok: false, message: 'Enter a web address, like https://www.example.com.' };
  }
  if (value.includes('*')) {
    return { ok: false, message: 'Wildcards are not allowed. Add each site on its own.' };
  }
  let url: ParsedUrl;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return { ok: false, message: 'That does not look like a web address.' };
  }
  if (url.username || url.password) {
    return { ok: false, message: 'Leave out any user name or password.' };
  }
  const host = url.hostname.replace(/\.$/, '');
  const local = LOCAL_HOSTS.has(host);
  if (url.protocol === 'http:' && !local) {
    return { ok: false, message: 'Use an https:// address (http:// works only for localhost).' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, message: 'Use an https:// address.' };
  }
  if (!local) {
    const labels = host.split('.');
    if (labels.length < 2 || !labels.every((label: string) => LABEL.test(label))) {
      return { ok: false, message: 'That does not look like a web address.' };
    }
    if (/^\d+$/.test(labels.at(-1)!)) {
      return { ok: false, message: "Use the site's domain name, not an IP address." };
    }
  }
  return { ok: true, origin: `${url.protocol}//${host}${url.port ? `:${url.port}` : ''}` };
}

/** The host part of a stored origin, for messages ("Your form on www.example.com …"). */
export function formOriginHost(origin: string): string {
  return origin.replace(/^https?:\/\//, '');
}
