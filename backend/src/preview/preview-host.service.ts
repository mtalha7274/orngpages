import { createHash } from 'node:crypto';
import { AppDataService } from '../apps/app-data.service';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { lookup } from 'node:dns/promises';
import { Repository } from 'typeorm';
import { AssetsService } from '../assets/assets.service';
import { SiteBuildService } from '../code/build/site-build.service';
import { CodeStoreService } from '../code/code-store.service';
import { renderCodeSite } from '../code/publish/render-code-site';
import { AppConfigService } from '../config/app-config.service';
import { ProjectBackendEntity, ProjectEntity } from '../database/entities';
import { EMAIL_LINK_PATH, openedEmailLink } from '../integrations/supabase/email-link';
import { addressShell, fillShell } from '../site-host/address-shells';
import { buildCsp } from '../site-host/csp';
import { PreviewChat, previewChatScriptTag } from '../edition/ports';
import {
  previewEpochOf,
  previewHostSuffix,
  previewSecret,
  verifyPreviewLabel,
} from './preview-token';

interface PreviewFile {
  body: string;
  contentType: string;
}

interface PreviewSite {
  files: Map<string, PreviewFile>;
  cspHashes: Parameters<typeof buildCsp>[0];
}

/** Rendered previews kept in memory, keyed by project and version (a new version is a new key). */
const CACHE_SIZE = 20;
/** `/__orngpages/preview-agent.<hash>.js`: content-addressed, so it can be cached for good. */
const AGENT_PATH_RE = /^\/__orngpages\/preview-agent\.([0-9a-f]{16})\.js$/;
const agentPath = (hash: string) => `/__orngpages/preview-agent.${hash}.js`;
const FILE_BY_PATH: Record<string, string> = {
  '/': 'index.html',
  '/robots.txt': 'robots.txt',
  '/sitemap.xml': 'sitemap.xml',
  '/thank-you': 'thank-you.html',
};

function messagePage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;color:#1a1a1a;background:#fafafa;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;margin:0}main{padding:2rem;max-width:28rem}h1{font-size:1.5rem;margin:0 0 .5rem}</style></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
}

/**
 * PREVIEW-PLAN V1: the builder's preview as a real site at a real address. Serves the draft's latest version rendered
 * by `renderCodeSite`, the same function publishing uses (in `preview` mode: plus edit stamps), so the preview and
 * the live site are the same HTML, CSS and runtime. Mounted on the API process ahead of every Nest route, and only
 * for preview hosts (`<label>--preview.ROOT_DOMAIN`, or `<label>.PREVIEW_ROOT_DOMAIN` in dev).
 */
@Injectable()
export class PreviewHostService {
  private readonly logger = new Logger(PreviewHostService.name);
  private readonly cache = new Map<string, Promise<PreviewSite>>();

  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly code: CodeStoreService,
    private readonly builder: SiteBuildService,
    private readonly assets: AssetsService,
    private readonly config: AppConfigService,
    private readonly appData: AppDataService,
    private readonly bot: PreviewChat,
  ) {}

  private get secret(): string {
    return previewSecret(this.config);
  }

  private get hostSuffix(): string {
    return previewHostSuffix(this.config);
  }

  /** Logs a warning when preview addresses don't resolve: the builder then falls back to its in-browser preview
   * and hides the browser bar, silently. Public loopback names like `lvh.me` are often dropped by routers' DNS
   * rebinding protection; `*.localhost` always resolves. Never throws. */
  async checkDns(): Promise<void> {
    const host = `dns-check${this.hostSuffix}`;
    try {
      await lookup(host);
    } catch {
      this.logger.warn(
        `preview.dns_unresolved ${host} doesn't resolve, so the builder can't load previews by address. Set PREVIEW_ROOT_DOMAIN=preview.localhost locally, or point *${this.hostSuffix} at the API.`,
      );
    }
  }

  /** The preview label when `host` is a preview address, else null (the request is an ordinary API call). */
  labelOf(host: string | undefined): string | null {
    const normalized = (host ?? '').toLowerCase().replace(/:\d+$/, '');
    const suffix = this.hostSuffix;
    if (!normalized.endsWith(suffix)) {
      return null;
    }
    const label = normalized.slice(0, -suffix.length);
    return label.includes('.') ? null : label;
  }

  /** Express middleware: preview hosts are answered here; everything else continues to the API. */
  middleware() {
    return (req: Request, res: Response, next: () => void) => {
      const label = this.labelOf(req.headers.host);
      if (label === null) {
        next();
        return;
      }
      if (req.path.startsWith('/_api/v1/')) {
        next();
        return;
      }
      this.serve(label, req, res).catch((error: unknown) => {
        this.logger.error(`preview.failed ${error instanceof Error ? error.stack : String(error)}`);
        if (!res.headersSent) {
          this.send(
            res,
            500,
            'text/html; charset=utf-8',
            messagePage('Preview unavailable', 'Try reloading.'),
          );
        }
      });
    };
  }

  private async serve(label: string, req: Request, res: Response): Promise<void> {
    const projectId = await verifyPreviewLabel(label, this.secret, (id) =>
      previewEpochOf(this.projects.manager, id),
    );
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/_bot/')) {
      res.status(405).end();
      return;
    }
    const project = projectId ? await this.projects.findOne({ where: { id: projectId } }) : null;
    // ORNGBOT-PARTNER-PLAN PK2: the chat in the preview, as on the live site.
    if (project && (await this.bot.handle(project, req, res))) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    if (!project) {
      this.send(
        res,
        404,
        'text/html; charset=utf-8',
        messagePage('This preview has expired', 'Reload the builder to get a fresh one.'),
      );
      return;
    }

    // EXTERNAL-BACKEND-PLAN EB6.6: a sign-in email's link, as on the live site.
    if (req.path === EMAIL_LINK_PATH) {
      const backend = await this.projects.manager.findOne(ProjectBackendEntity, {
        where: { projectId: project.id },
        select: { id: true, ref: true },
      });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      const origin = `${req.protocol}://${req.headers.host}`;
      res.redirect(303, openedEmailLink(origin, backend?.ref ?? null, req.query));
      return;
    }

    const agent = AGENT_PATH_RE.exec(req.path);
    if (agent) {
      const vendor = await this.builder.vendor();
      if (agent[1] !== vendor.attachHash) {
        this.send(res, 404, 'text/plain; charset=utf-8', 'Not found');
        return;
      }
      this.send(res, 200, 'text/javascript; charset=utf-8', vendor.attach);
      return;
    }

    const chat = await this.bot.botFor(project);
    const site = await this.render(
      project,
      `${req.protocol}://${req.headers.host}`,
      chat?.publicId,
    );
    const path = req.path === '/' ? '/' : req.path.replace(/\/+$/, '') || '/';
    let filename = FILE_BY_PATH[path];
    if (
      !filename &&
      /^\/[a-z0-9/-]+$/.test(path) &&
      site.files.has(`${path.slice(1)}/index.html`)
    ) {
      filename = `${path.slice(1)}/index.html`;
    }
    // DY3.2: the store islands bundle (the cart works here; ordering needs the published site).
    if (
      !filename &&
      /^\/_assets\/(?:store-islands|app-runtime|supabase|app-code)\.[0-9a-f]{16}\.js$/.test(path) &&
      site.files.has(path.slice(1))
    ) {
      filename = path.slice(1);
    }
    const shell =
      !filename && !path.startsWith('/_') ? addressShell(site.files.keys(), path) : null;
    if (shell) filename = shell.file;
    else if (!filename && !path.startsWith('/_') && site.files.has('app-shell.html'))
      filename = 'app-shell.html';
    const file = site.files.get(filename ?? '404.html');
    if (!file) {
      this.send(res, 404, 'text/html; charset=utf-8', messagePage('Page not found', ''));
      return;
    }
    if (file.contentType.startsWith('text/html')) {
      res.setHeader('Content-Security-Policy', this.csp(site.cspHashes));
    }
    const body = shell ? fillShell(file.body, shell.params) : file.body;
    this.send(res, filename ? 200 : 404, file.contentType, body, req.method === 'HEAD');
  }

  /** The published site's own CSP, plus the agent script (same origin) and framing by the dashboard only. */
  private csp(hashes: Parameters<typeof buildCsp>[0]): string {
    return buildCsp(hashes, this.config.get('storage').ASSETS_PUBLIC_BASE_URL, {
      frameAncestors: new URL(this.config.get('core').APP_URL).origin,
      scriptSelf: true,
    });
  }

  private send(res: Response, status: number, type: string, body: string, headOnly = false): void {
    res.status(status);
    res.setHeader('Content-Type', type);
    // A draft is never cached; the agent script's URL changes with its content, so it's kept for good.
    res.setHeader(
      'Cache-Control',
      type.startsWith('text/javascript') && status === 200
        ? 'private, max-age=31536000, immutable'
        : 'no-store',
    );
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (headOnly) {
      res.end();
      return;
    }
    res.send(body);
  }

  private render(project: ProjectEntity, origin: string, chat?: string): Promise<PreviewSite> {
    // DY2.4: a data change (dataRevision) shows in the preview like a code change does; turning AI on or off too.
    // The site's settings too (the tab icon, the business details in the page's data): they change no version.
    const settings = createHash('sha256')
      .update(JSON.stringify(project.siteSettings))
      .digest('hex')
      .slice(0, 16);
    const key = `${project.id}:${project.contentVersion}:${project.codeVersionId ?? ''}:${project.dataRevision}:${settings}:${origin}:${chat ?? ''}`;
    let site = this.cache.get(key);
    if (!site) {
      site = this.renderNow(project, origin, chat);
      site.catch(() => this.cache.delete(key));
      this.cache.set(key, site);
      if (this.cache.size > CACHE_SIZE) {
        this.cache.delete(this.cache.keys().next().value!);
      }
    }
    return site;
  }

  private async renderNow(
    project: ProjectEntity,
    origin: string,
    chat?: string,
  ): Promise<PreviewSite> {
    const [files, assets, vendor] = await Promise.all([
      this.code.readFiles(project.id),
      this.assets.resolveForPage(project.id, project.siteSettings, project.seo, []),
      this.builder.vendor(),
    ]);
    // DY2.2: the preview shows the site's live records (there's no separate preview data in the first slice, §15).
    const draft = await this.builder.build(files, {
      mode: 'preview',
      year: new Date().getUTCFullYear(),
    });
    const result = await renderCodeSite(this.builder, {
      files,
      siteUrl: origin,
      publishedAt: new Date(),
      formEndpoint: '/_forms/contact',
      siteSettings: project.siteSettings,
      assets,
      mode: 'preview',
      app: draft.ok ? await this.appData.renderInput(project.id, draft.app) : undefined,
      country: project.intakeAnswers.country,
    });
    const withAgent = (html: string) =>
      html
        .replace(
          '</head>',
          `<meta name="robots" content="noindex"/><meta name="orngpages-content-version" content="${project.contentVersion}"/></head>`,
        )
        .replace(
          '</body>',
          `<script src="${agentPath(vendor.attachHash)}" defer></script>${chat ? previewChatScriptTag({ publicId: chat }) : ''}</body>`,
        );
    return {
      files: new Map(
        result.files.map((file) => [
          file.path,
          {
            contentType: file.contentType,
            body: file.contentType.startsWith('text/html') ? withAgent(file.body) : file.body,
          },
        ]),
      ),
      cspHashes: result.cspHashes,
    };
  }
}
