import { createHash } from 'node:crypto';
import { siteRequests } from '../observability/metrics';
import { All, Controller, Get, Head, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { AnalyticsCollectorService } from '../analytics/collector.service';
import { type AddressShell, addressShell, fillShell } from './address-shells';
import { buildCsp } from './csp';
import { DeploymentManifestCacheService } from './deployment-manifest-cache.service';
import { HostResolverService, type ResolvedSite } from './host-resolver.service';
import { SiteFileCacheService } from './site-file-cache.service';

/** The prerendered widget from `LeadFormFields` (`<div class="cf-turnstile" data-sitekey="…"></div>`). */
const TURNSTILE_WIDGET = /<div class="cf-turnstile" data-sitekey="[^"]*"><\/div>/g;

/** DY3.2: the store islands bundle, a hashed file of each deployment that has an island. */
const ISLANDS_PATH_RE =
  /^\/_assets\/(?:store-islands|app-runtime|supabase|app-code)\.[0-9a-f]{16}\.js$/;

const FILE_BY_PATH: Record<string, string> = {
  '/': 'index.html',
  '/robots.txt': 'robots.txt',
  '/sitemap.xml': 'sitemap.xml',
  '/thank-you': 'thank-you.html',
  // ANALYTICS-SEO-PLAN AS1.2: real icon files (sites published before it have none and answer 404).
  '/favicon.ico': 'favicon.ico',
  '/favicon.svg': 'favicon.svg',
  '/apple-touch-icon.png': 'apple-touch-icon.png',
};

const ICON_FILES = new Set(['favicon.ico', 'favicon.svg', 'apple-touch-icon.png']);

function messagePage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="robots" content="noindex" /><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;color:#1a1a1a;background:#fafafa;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;margin:0}main{padding:2rem;max-width:28rem}h1{font-size:1.5rem;margin:0 0 .5rem}</style></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
}

/** For the host's own pages (not set up, coming soon): inline styles, nothing else. helmet's CSP is off on this
 * process (`ownCsp`), so every HTML response sets its policy here. */
const MESSAGE_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const NOT_SET_UP_HTML = messagePage("This site isn't set up yet", 'Nothing to see here.');
const COMING_SOON_HTML = messagePage('Coming soon', "This site isn't live yet. Check back later.");

/** `sites` process routing (B10.3.3): serves the active deployment's static files by Host header, with the
 * response headers, CSP and special states from B10.3.5-7. Registered after `SitesHealthController` so
 * `/_health` still matches first. */
@Controller()
export class SiteServingController {
  constructor(
    private readonly hostResolver: HostResolverService,
    private readonly fileCache: SiteFileCacheService,
    private readonly manifests: DeploymentManifestCacheService,
    private readonly config: AppConfigService,
    private readonly analytics: AnalyticsCollectorService,
  ) {}

  // TODO Phase 2: A/B tests (serving one of several deployment variants per visitor) would plug in here, as variant
  // selection before `fileCache.get` resolves the file. Analytics is built (ANALYTICS-SEO-PLAN AS2).

  // `*path` alone (path-to-regexp v6, used by Express 5) requires at least one segment and never matches
  // `/` itself — passing both paths is the simplest way to cover every path including the root.
  @Get(['/', '*path'])
  @Head(['/', '*path'])
  async serve(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (req.path === '/_health') {
      // Belt-and-suspenders: `SitesHealthController` should already claim this route ahead of this
      // controller's wildcard, but liveness checks are cheap to make correct regardless of module order.
      res.status(200).json({ status: 'ok' });
      return;
    }

    const host = req.headers.host;
    if (!host) {
      res.status(400).end();
      return;
    }

    const resolved = await this.hostResolver.resolve(host);
    if (!resolved) {
      this.sendHtml(res, 404, NOT_SET_UP_HTML);
      return;
    }
    if (resolved.redirectTo) {
      res.redirect(301, `${resolved.redirectTo}${req.originalUrl}`);
      return;
    }
    if (!this.isLive(resolved)) {
      this.applySecurityHeaders(res, req);
      this.sendHtml(res, 200, COMING_SOON_HTML);
      return;
    }
    // AS1.8: the IndexNow key file proves we may submit this host's pages.
    const indexNowKey = this.config.get('cdn').INDEXNOW_KEY;
    if (indexNowKey && req.path === `/${indexNowKey}.txt`) {
      this.applySecurityHeaders(res, req);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(indexNowKey);
      return;
    }

    const contentKey = resolved.liveContentKey ?? resolved.liveDeploymentId!;
    const manifest = () =>
      this.manifests.get(
        resolved.projectId,
        resolved.liveDeploymentId!,
        contentKey,
        resolved.liveStoragePrefix ?? undefined,
      );
    const path = req.path === '/' ? '/' : req.path.replace(/\/+$/, '') || '/';
    let filename: string | undefined = FILE_BY_PATH[path];
    // C7.4: a code site's other pages live at `<path>/index.html`.
    if (!filename && /^\/[a-z0-9/-]+$/.test(path)) {
      const candidate = `${path.slice(1)}/index.html`;
      if ((await manifest()).files.some((file) => file.path === candidate)) {
        filename = candidate;
      }
    }
    const islands = !filename && ISLANDS_PATH_RE.test(path);
    if (islands && (await manifest()).files.some((file) => file.path === path.slice(1))) {
      filename = path.slice(1);
    }
    // ANALYTICS-SEO-PLAN AS1.7: a renamed page or a product whose link changed sends its old address on, before the
    // 404 and before an app's shell (which otherwise answers every unknown path).
    const redirect =
      filename || islands
        ? undefined
        : (await manifest()).redirects?.find((candidate) => candidate.fromPath === path);
    if (redirect) {
      const query = req.originalUrl.indexOf('?');
      this.applySecurityHeaders(res, req);
      // An hour, not forever: the owner can remove a redirect, and browsers keep a 301 as long as they're told.
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.redirect(301, `${redirect.toPath}${query === -1 ? '' : req.originalUrl.slice(query)}`);
      return;
    }
    let shell: AddressShell | null = null;
    if (!filename && !path.startsWith('/_')) {
      const files = (await manifest()).files.map((f) => f.path);
      shell = addressShell(files, path);
      filename = shell?.file ?? (files.includes('app-shell.html') ? 'app-shell.html' : undefined);
    }
    const status = filename ? 200 : 404;
    const servedFilename = filename ?? '404.html';

    const file = await this.fileCache.get(contentKey, resolved.liveStoragePrefix!, servedFilename);
    siteRequests.inc({
      status: String(file ? status : 404),
      cache: file?.fromCache ? 'hit' : 'miss',
    });
    if (!file) {
      this.sendHtml(res, 404, NOT_SET_UP_HTML);
      return;
    }

    const etag = `"${contentKey.replace(':', '-')}-${createHash('sha1').update(servedFilename).digest('hex').slice(0, 16)}"`;
    // Every header goes on before the ETag check: browsers merge a 304's headers into the cached page, so a 304
    // without the site's CSP would render the page under another policy (SITE-IMAGES-PLAN J1: images and the
    // form's scripts blocked on every revisit).
    this.applySecurityHeaders(res, req);
    if (file.contentType.startsWith('text/html')) {
      res.setHeader(
        'Content-Security-Policy',
        buildCsp((await manifest()).cspHashes, this.config.get('storage').ASSETS_PUBLIC_BASE_URL),
      );
    }
    res.setHeader(
      'Cache-Control',
      // The islands file's name changes with its content.
      islands && filename
        ? 'public, max-age=31536000, immutable'
        : ICON_FILES.has(servedFilename)
          ? 'public, max-age=86400'
          : 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400',
    );
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    // AS2.10: search engines and AI assistants reading the site, by name (never a person's visit).
    if (file.contentType.startsWith('text/html')) {
      void this.analytics
        .crawler(resolved.projectId, req.headers['user-agent'])
        .catch(() => undefined);
    }
    res.status(status);
    res.setHeader('Content-Type', file.contentType);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const body = shell ? fillShell(file.body.toString('utf8'), shell.params) : file.body;
    // O32: Turnstile can't run on a custom domain (not on the key's hostname list), so its widget would show
    // "Unable to connect" and block every lead. Without the widget the runtime never loads Turnstile, and
    // `FormIngestionController` skips the check on these hosts.
    if (file.contentType.startsWith('text/html') && !this.hostResolver.isPlatformHost(host)) {
      res.send(body.toString('utf8').replace(TURNSTILE_WIDGET, ''));
      return;
    }
    res.send(body);
  }

  /** Any other method (POST/PUT/DELETE/…) than GET/HEAD, on any path this controller reaches, is a 405 —
   * `POST /_forms/contact` is handled by `FormIngestionController` (B11.1), registered before this one. */
  @All(['/', '*path'])
  reject(@Res() res: Response): void {
    res.status(405).end();
  }

  private isLive(resolved: ResolvedSite): boolean {
    // A billing lapse (B13.4.3) flips the project to UNPUBLISHED, so this already covers it — no separate
    // real-time payment check needed here.
    return resolved.status === 'PUBLISHED' && resolved.liveDeploymentId !== null;
  }

  private applySecurityHeaders(res: Response, req: Request): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.protocol === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    }
  }

  private sendHtml(res: Response, status: number, body: string): void {
    res.status(status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', MESSAGE_PAGE_CSP);
    res.setHeader(
      'Cache-Control',
      'public, max-age=60, s-maxage=300, stale-while-revalidate=86400',
    );
    res.send(body);
  }
}
