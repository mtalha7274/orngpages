import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 6_000;
const MAX_REDIRECTS = 3;
const MAX_TEXT_CHARS = 1_500;
const MAX_LINKS_PER_MESSAGE = 3;

export class LinkError extends Error {
  constructor(
    readonly code:
      'INVALID_LINK' | 'BLOCKED_ADDRESS' | 'UNREACHABLE' | 'NOT_AN_IMAGE' | 'TOO_LARGE',
    message: string,
  ) {
    super(message);
  }
}

// Loopback, private, link-local, CGNAT, multicast, reserved and documentation ranges: a shared link must never
// make the server talk to its own network (SSRF).
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) {
    return false;
  }
  // IPv4-mapped IPv6 (::ffff:10.0.0.1) is judged by the IPv4 inside it. A `::ffff:0:0/96` rule can't be used:
  // BlockList applies mapped rules to plain IPv4 too, which would block every IPv4 address.
  if (family === 6 && /^::ffff:/i.test(ip)) {
    const embedded = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip)?.[1];
    return embedded ? isPublicAddress(embedded) : false;
  }
  return !blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/** http(s) links in a chat message, deduplicated, trailing punctuation trimmed, capped at 3. */
export function extractLinks(message: string): string[] {
  const found = message.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [];
  const cleaned = found.map((link) => link.replace(/[.,;:!?)\]}>]+$/, ''));
  return [...new Set(cleaned)].slice(0, MAX_LINKS_PER_MESSAGE);
}

/** Palette sites put the colors in the URL itself: colorhunt.co/palette/f9f5f6f8e8eefdcedff2bed1 (runs of 6
 * hex digits) or coolors.co/palette/264653-2a9d8f-e9c46a (dash-separated). Also `#rrggbb` / `%23rrggbb`. */
export function colorsFromUrl(url: URL): string[] {
  const colors: string[] = [];
  const raw = `${url.pathname}${url.search}${url.hash}`;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Malformed %-escapes: scan the raw string instead.
  }
  const mentionsColor = /palette|colou?r/i.test(`${url.hostname}${url.pathname}`);
  for (const segment of decoded.split(/[/?&=]/)) {
    const groups = segment.split('-');
    if (groups.length >= 2 && groups.every((group) => /^[0-9a-f]{6}$/i.test(group))) {
      colors.push(...groups);
    } else if (mentionsColor && /^(?:[0-9a-f]{6}){2,8}$/i.test(segment)) {
      colors.push(...(segment.match(/[0-9a-f]{6}/gi) ?? []));
    }
  }
  for (const match of decoded.matchAll(/#([0-9a-f]{6})\b/gi)) {
    colors.push(match[1] ?? '');
  }
  return [...new Set(colors.filter(Boolean).map((hex) => `#${hex.toLowerCase()}`))].slice(0, 12);
}

export interface PageInfo {
  title: string | null;
  description: string | null;
  siteName: string | null;
  themeColor: string | null;
  text: string;
  pageColors: string[];
}

/** The last Unicode character; a page can write any number. */
const MAX_CODE_POINT = 0x10ffff;

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (entity, code: string) =>
      Number(code) <= MAX_CODE_POINT ? String.fromCodePoint(Number(code)) : entity,
    );
}

function clean(value: string | undefined | null, max: number): string | null {
  if (!value) {
    return null;
  }
  const text = decodeEntities(value).replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

function metaContent(html: string, key: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (name?.toLowerCase() === key) {
      return /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? null;
    }
  }
  return null;
}

function normalizeHex(hex: string): string {
  const value = hex.toLowerCase();
  return value.length === 4
    ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`
    : value;
}

/** Title, description and readable text from an HTML page, plus the colors it uses most (black and white
 * left out: they're on every page and say nothing about its palette). */
export function extractPageInfo(html: string): PageInfo {
  const counts = new Map<string, number>();
  for (const match of html.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = normalizeHex(match[0]);
    if (hex !== '#000000' && hex !== '#ffffff') {
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  }
  const pageColors = [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hex]) => hex);

  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  const themeColor = metaContent(html, 'theme-color');
  return {
    title: clean(
      metaContent(html, 'og:title') ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1],
      160,
    ),
    description: clean(
      metaContent(html, 'og:description') ?? metaContent(html, 'description'),
      300,
    ),
    siteName: clean(metaContent(html, 'og:site_name'), 80),
    themeColor:
      themeColor && /^#[0-9a-f]{3,6}$/i.test(themeColor) ? normalizeHex(themeColor) : null,
    text: clean(body, MAX_TEXT_CHARS) ?? '',
    pageColors,
  };
}

interface FetchedPage {
  finalUrl: string;
  contentType: string;
  html: string | null;
}

/** Opens a public URL: every hop (including redirects) is resolved and checked, and the socket connects to that
 * checked IP, so DNS can't point the request at an internal address in between (rebinding). Returns the final
 * response (2xx), unread. */
async function openPublic(
  link: string,
  deadline: number,
  accept: string,
): Promise<{ response: IncomingMessage; url: URL }> {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new LinkError('INVALID_LINK', "That doesn't look like a valid link.");
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new LinkError('INVALID_LINK', 'Only http and https links can be opened.');
    }
    if (url.port !== '' || url.username || url.password) {
      throw new LinkError('BLOCKED_ADDRESS', "That link can't be opened.");
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    // eslint-disable-next-line no-await-in-loop -- each redirect hop is resolved and checked on its own
    const addresses = await lookup(hostname, { all: true, verbatim: true }).catch(() => []);
    if (addresses.length === 0) {
      throw new LinkError('UNREACHABLE', `Couldn't find ${url.hostname}.`);
    }
    if (!addresses.every((entry) => isPublicAddress(entry.address))) {
      throw new LinkError('BLOCKED_ADDRESS', "That link points somewhere that can't be opened.");
    }
    const target = addresses[0]!;
    // eslint-disable-next-line no-await-in-loop -- each redirect hop depends on the previous response
    const response = await requestOnce(url, target.address, target.family, deadline, accept);
    const location = response.headers.location;
    if (
      response.statusCode &&
      response.statusCode >= 300 &&
      response.statusCode < 400 &&
      location
    ) {
      response.destroy();
      url = new URL(location, url);
      continue;
    }
    if (!response.statusCode || response.statusCode >= 400) {
      response.destroy();
      throw new LinkError(
        'UNREACHABLE',
        `${url.hostname} answered with an error (${response.statusCode}).`,
      );
    }
    return { response, url };
  }
  throw new LinkError('UNREACHABLE', 'That link redirects too many times.');
}

/** GETs a public web page (see `openPublic`). `maxBytes` caps what's read (default 1 MB); a longer page is cut
 * there, which usually still holds its <head> and most of its text. */
export async function fetchPublicPage(
  link: string,
  options: { maxBytes?: number } = {},
): Promise<FetchedPage> {
  const deadline = Date.now() + TIMEOUT_MS;
  const { response, url } = await openPublic(
    link,
    deadline,
    'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
  );
  const contentType = (response.headers['content-type'] ?? '').toLowerCase();
  // XML too, for sitemaps (SITE-IMPORT-PLAN I1.2); it's text like a page.
  if (!/text\/html|application\/xhtml|text\/plain|[/+]xml/.test(contentType)) {
    response.destroy();
    return { finalUrl: url.toString(), contentType, html: null };
  }
  const body = await readBody(response, deadline, options.maxBytes ?? MAX_BYTES, 'truncate');
  return { finalUrl: url.toString(), contentType, html: body.toString('utf8') };
}

/**
 * ORNGBOT-PLAN §8: GETs a public page or API as text, with the same checks as `fetchPublicPage` (every hop resolved
 * and checked, the socket pinned to the checked IP), JSON included. A body over `maxBytes` is refused, not cut, since
 * half a JSON document can't be read.
 */
export async function fetchPublicText(
  link: string,
  options: { maxBytes: number },
): Promise<{ finalUrl: string; contentType: string; body: string }> {
  const deadline = Date.now() + TIMEOUT_MS;
  const { response, url } = await openPublic(
    link,
    deadline,
    'application/json,text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
  );
  const contentType = (response.headers['content-type'] ?? '').toLowerCase();
  if (contentType && !/json|text\/|xml/.test(contentType)) {
    response.destroy();
    throw new LinkError('UNREACHABLE', 'That address returns a file, not a page or data.');
  }
  const body = await readBody(response, deadline, options.maxBytes, 'reject').catch(
    (error: unknown) => {
      // readBody's messages speak of images; say what happened to this address instead.
      if (error instanceof LinkError && error.code === 'TOO_LARGE') {
        throw new LinkError(
          'TOO_LARGE',
          `That address returns more than ${Math.round(options.maxBytes / 1_000_000)} MB.`,
        );
      }
      if (error instanceof LinkError) {
        throw new LinkError(error.code, 'That address took too long to answer.');
      }
      throw error;
    },
  );
  return { finalUrl: url.toString(), contentType, body: body.toString('utf8') };
}

/**
 * ORNGBOT-APP-PLAN BA11.2: one request of a page rendered in the headless browser (its HTML, scripts, styles and data
 * calls), with the same checks as `fetchPublicPage`: every hop resolved and checked, the socket pinned to the checked
 * address. Any text-like type is allowed (scripts are often `application/javascript`); a body over `maxBytes` is
 * refused.
 */
export async function fetchPublicResource(
  link: string,
  options: { maxBytes: number },
): Promise<{
  finalUrl: string;
  status: number;
  contentType: string;
  body: Buffer;
  /** CLONE-ORIGINAL-PLAN CO4.3: the host's `access-control-allow-origin`, when it sent one. */
  allowOrigin: string | null;
}> {
  const deadline = Date.now() + TIMEOUT_MS;
  const { response, url } = await openPublic(link, deadline, '*/*');
  const contentType = (response.headers['content-type'] ?? '').toLowerCase();
  const body = await readBody(response, deadline, options.maxBytes, 'reject');
  const allow = response.headers['access-control-allow-origin'];
  return {
    finalUrl: url.toString(),
    status: response.statusCode ?? 200,
    contentType,
    body,
    allowOrigin: typeof allow === 'string' ? allow : null,
  };
}

const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|avif)\b/;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 20_000;

/** SITE-IMAGES-PLAN J4.3 / SITE-IMPORT-PLAN I3.1: downloads a public image with the same SSRF guards as a page.
 * Only JPEG, PNG, WebP, GIF and AVIF, up to 15 MB; anything else (a page, a share link, a video) is refused with
 * a message the owner can act on. */
export async function fetchPublicImage(
  link: string,
): Promise<{ finalUrl: string; contentType: string; buffer: Buffer }> {
  const deadline = Date.now() + IMAGE_TIMEOUT_MS;
  const { response, url } = await openPublic(
    link,
    deadline,
    'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9',
  );
  const contentType = (response.headers['content-type'] ?? '').toLowerCase();
  if (!IMAGE_TYPES.test(contentType)) {
    response.destroy();
    throw new LinkError(
      'NOT_AN_IMAGE',
      /text\/html/.test(contentType)
        ? 'That link opens a page, not an image. Download the photo and use Choose image instead.'
        : "That link isn't a JPEG, PNG, WebP or GIF image.",
    );
  }
  const declared = Number(response.headers['content-length'] ?? 0);
  if (declared > MAX_IMAGE_BYTES) {
    response.destroy();
    throw new LinkError('TOO_LARGE', 'That image is over 15 MB.');
  }
  const buffer = await readBody(response, deadline, MAX_IMAGE_BYTES, 'reject');
  return { finalUrl: url.toString(), contentType, buffer };
}

/**
 * ORNGBOT-FEATURES-PLAN BF11.3: POSTs a body to a public https address, with `openPublic`'s checks (the host resolved
 * now, every address public, the socket pinned to the checked one, no port or credentials in the link). Redirects
 * aren't followed; the status is returned whatever it is, and the response body is thrown away.
 */
export async function postPublic(
  link: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ status: number }> {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new LinkError('INVALID_LINK', "That doesn't look like a valid link.");
  }
  if (url.protocol !== 'https:') {
    throw new LinkError('INVALID_LINK', 'Only https addresses can be used.');
  }
  if (url.port !== '' || url.username || url.password) {
    throw new LinkError('BLOCKED_ADDRESS', "That address can't be used.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(hostname, { all: true, verbatim: true }).catch(() => []);
  if (addresses.length === 0) throw new LinkError('UNREACHABLE', `Couldn't find ${url.hostname}.`);
  if (!addresses.every((entry) => isPublicAddress(entry.address))) {
    throw new LinkError('BLOCKED_ADDRESS', 'That address points somewhere that can’t be reached.');
  }
  const target = addresses[0]!;
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: target.address,
        family: target.family,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          ...headers,
          Host: url.host,
          'Content-Length': Buffer.byteLength(body),
          'Accept-Encoding': 'identity',
        },
        timeout: timeoutMs,
        ...(isIP(url.hostname) === 0 ? { servername: url.hostname } : {}),
      },
      (response) => {
        response.resume();
        resolve({ status: response.statusCode ?? 0 });
        response.destroy();
      },
    );
    req.on('timeout', () =>
      req.destroy(new LinkError('UNREACHABLE', 'It took too long to answer.')),
    );
    req.on('error', (error) =>
      reject(
        error instanceof LinkError ? error : new LinkError('UNREACHABLE', "Couldn't reach it."),
      ),
    );
    req.end(body);
  });
}

function requestOnce(
  url: URL,
  ip: string,
  family: number,
  deadline: number,
  accept: string,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const performRequest = isHttps ? httpsRequest : httpRequest;
    const req = performRequest(
      {
        host: ip,
        family,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          Host: url.host,
          'User-Agent':
            'Mozilla/5.0 (compatible; AgentBot/1.0; link preview for a website builder)',
          Accept: accept,
          'Accept-Encoding': 'identity',
        },
        timeout: Math.max(1, deadline - Date.now()),
        ...(isHttps && isIP(url.hostname) === 0 ? { servername: url.hostname } : {}),
      },
      resolve,
    );
    req.on('timeout', () =>
      req.destroy(new LinkError('UNREACHABLE', 'That link took too long to load.')),
    );
    req.on('error', (error) =>
      reject(
        error instanceof LinkError
          ? error
          : new LinkError('UNREACHABLE', "Couldn't open that link."),
      ),
    );
    req.end();
  });
}

/** Reads a response body up to `maxBytes`. `truncate` keeps what arrived (a page that trickles forever or runs
 * long still yields its start); `reject` fails instead (a cut-off image is useless). */
function readBody(
  response: IncomingMessage,
  deadline: number,
  maxBytes: number,
  overflow: 'truncate' | 'reject',
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (error?: LinkError) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        reject(error);
      } else {
        resolve(Buffer.concat(chunks));
      }
    };
    const timer = setTimeout(
      () => {
        response.destroy();
        finish(
          overflow === 'reject'
            ? new LinkError('UNREACHABLE', 'That image took too long to download.')
            : undefined,
        );
      },
      Math.max(1, deadline - Date.now()),
    );
    response.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= maxBytes) {
        response.destroy();
        finish(
          overflow === 'reject'
            ? new LinkError('TOO_LARGE', 'That image is over 15 MB.')
            : undefined,
        );
      }
    });
    response.on('end', () => finish());
    response.on('error', () =>
      finish(
        overflow === 'reject'
          ? new LinkError('UNREACHABLE', "Couldn't download that image.")
          : undefined,
      ),
    );
  });
}
