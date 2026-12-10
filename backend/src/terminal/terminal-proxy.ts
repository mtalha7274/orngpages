import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  request,
  type ServerResponse,
} from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';

/** Where a proxied request goes: a terminal's loopback port, with ttyd's credential. */
export interface ProxyTarget {
  port: number;
  authorization: string;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const TTY_PATH_RE = new RegExp(`^/api/v1/projects/(${UUID})/terminal/tty(?:/|$)`, 'i');

/** The project of a request for a terminal's page or socket (`…/terminal/tty/…`), or null for any other path. */
export function ttyProjectId(url: string | undefined): string | null {
  const path = (url ?? '').split('?')[0] ?? '';
  return TTY_PATH_RE.exec(path)?.[1]?.toLowerCase() ?? null;
}

/** ttyd serves under this path (`--base-path`), the same one the browser asks for. */
export function ttyBasePath(projectId: string): string {
  return `/api/v1/projects/${projectId}/terminal/tty`;
}

/** One cookie's value from a `Cookie` header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * A WebSocket upgrade must come from the dashboard's own page (cross-site WebSocket hijacking): its `Origin` is the
 * app's address, or the address the request itself came in on (the dashboard and its API share one origin).
 */
export function originAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin) return false;
  try {
    const value = new URL(origin).origin;
    return allowed.some((entry) => {
      try {
        return new URL(entry).origin === value;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
/** Never passed to ttyd: our cookies and sign-in, and what the front proxies added. */
const PRIVATE = new Set(['cookie', 'authorization', 'host', 'forwarded']);

/** The request's headers as ttyd gets them: our credential instead of the browser's cookies. */
export function upstreamHeaders(
  headers: IncomingHttpHeaders,
  target: ProxyTarget,
  options: { upgrade?: boolean } = {},
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    const name = key.toLowerCase();
    if (value === undefined || PRIVATE.has(name) || name.startsWith('x-forwarded-')) continue;
    if (
      HOP_BY_HOP.has(name) &&
      !(options.upgrade && (name === 'upgrade' || name === 'connection'))
    ) {
      continue;
    }
    out[name] = value;
  }
  out.host = `127.0.0.1:${target.port}`;
  out.authorization = target.authorization;
  return out;
}

/**
 * The terminal page's own security headers (helmet's defaults would block its inline script and the framing). Only
 * the dashboard may frame it, and it talks only to its own address.
 */
export function terminalPageHeaders(frameAncestors: readonly string[]): Record<string, string> {
  return {
    'content-security-policy': [
      "default-src 'self'",
      // ttyd's page is one HTML file with its script and styles inline.
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self'",
      `frame-ancestors 'self' ${frameAncestors.join(' ')}`.trim(),
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; '),
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin',
  };
}

/**
 * Added to ttyd's page: ttyd flashes a ✂ over the terminal on every copy, with no setting to turn it off. This hides
 * that one message; the same box's others ("Reconnecting...", "Connection Closed") still show.
 */
export const PAGE_SCRIPT = `<script>(function(){var CUT='\\u2702';function check(n){if(n&&n.nodeType===1&&n.style&&n.style.borderRadius==='15px'){n.style.visibility=n.textContent===CUT?'hidden':'';}}new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];check(m.target.nodeType===1?m.target:m.target.parentNode);for(var j=0;j<m.addedNodes.length;j++)check(m.addedNodes[j]);}}).observe(document.documentElement,{childList:true,subtree:true,characterData:true});})();</script>`;

/** ttyd's page with `PAGE_SCRIPT` added before `</body>` (or at the end). */
export function withPageScript(html: string): string {
  const at = html.lastIndexOf('</body>');
  return at === -1 ? html + PAGE_SCRIPT : html.slice(0, at) + PAGE_SCRIPT + html.slice(at);
}

/** Forwards one HTTP request (the page, `/token`, its assets) to ttyd. */
export function proxyHttp(
  req: IncomingMessage,
  res: ServerResponse,
  target: ProxyTarget,
  pageHeaders: Record<string, string>,
  onActivity: () => void,
): void {
  onActivity();
  const upstream = request(
    {
      host: '127.0.0.1',
      port: target.port,
      method: req.method,
      path: req.url,
      // Uncompressed, so the page can take `PAGE_SCRIPT` (ttyd is on loopback: size doesn't matter).
      headers: { ...upstreamHeaders(req.headers, target), 'accept-encoding': 'identity' },
    },
    (response) => {
      for (const name of [
        'content-security-policy',
        'x-frame-options',
        'cross-origin-opener-policy',
        'cross-origin-embedder-policy',
      ]) {
        res.removeHeader(name);
      }
      const headers: Record<string, string | string[]> = {};
      for (const [key, value] of Object.entries(response.headers)) {
        const name = key.toLowerCase();
        if (value === undefined || HOP_BY_HOP.has(name) || name === 'set-cookie') continue;
        headers[name] = value;
      }
      if (String(response.headers['content-type'] ?? '').includes('text/html')) {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const body = Buffer.from(withPageScript(Buffer.concat(chunks).toString('utf8')), 'utf8');
          delete headers['content-length'];
          delete headers['content-encoding'];
          res.writeHead(response.statusCode ?? 502, {
            ...headers,
            ...pageHeaders,
            'content-length': String(body.length),
          });
          res.end(body);
        });
        return;
      }
      res.writeHead(response.statusCode ?? 502, { ...headers, ...pageHeaders });
      response.on('data', onActivity);
      response.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', ...pageHeaders });
    }
    res.end('The terminal stopped. Reopen it from the builder.');
  });
  req.pipe(upstream);
}

/** Forwards a WebSocket upgrade to ttyd as raw bytes both ways. Returns a function that closes it. */
export function proxyUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  target: ProxyTarget,
  onActivity: () => void,
): () => void {
  const upstream = connect({ host: '127.0.0.1', port: target.port });
  const close = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.once('connect', () => {
    const headers = upstreamHeaders(req.headers, target, { upgrade: true });
    const lines = [`${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        // Header values never carry line breaks into the raw request.
        lines.push(`${name}: ${item.replaceAll(/[\r\n]/g, '')}`);
      }
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('data', onActivity);
  socket.on('data', onActivity);
  upstream.on('error', close);
  socket.on('error', close);
  upstream.on('close', () => socket.destroy());
  socket.on('close', () => upstream.destroy());
  return close;
}

/** Ends an upgrade we won't serve with a plain HTTP answer. */
export function refuseUpgrade(socket: Duplex, status: 401 | 403 | 404 | 503, reason: string): void {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${reason.length}\r\n\r\n${reason}`,
  );
}
