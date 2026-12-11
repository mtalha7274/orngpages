import {
  SITE_MANIFEST_PATH,
  type SeoReviewResponse,
  type UpdateSeoPageRequest,
} from '@repo/shared';
import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { CodeStoreService } from '../code/code-store.service';
import { AppConfigService } from '../config/app-config.service';
import { siteOrigin } from '../projects/live-url';
import type { ProjectEntity } from '../database/entities';
import { runSeoChecks } from './checks';
import { searchPages } from './checks/types';
import { SiteRedirectsService } from './redirects/site-redirects.service';
import { searchSettingsOf } from './render/search-files';

/**
 * ANALYTICS-SEO-PLAN AS4.2, AS4.3: the SEO page's review of the draft (what would publish), with the live site's
 * broken links and crawler visits from Analytics. The same findings feed `seo_review` and the publish card.
 */
@Injectable()
export class SeoReviewService {
  constructor(
    private readonly code: CodeStoreService,
    private readonly redirects: SiteRedirectsService,
    private readonly config: AppConfigService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async review(project: ProjectEntity): Promise<SeoReviewResponse> {
    await this.code.ensureCode(project.id);
    const [build, files, redirects, brokenRows, crawlerRows] = await Promise.all([
      this.code.buildCurrent(project.id),
      this.code.readFiles(project.id),
      this.redirects.list(project.id),
      this.dataSource.query<{ path: string; hits: number }[]>(
        `SELECT value AS path, SUM(pageviews)::int AS hits FROM site_stats_daily
          WHERE "projectId" = $1 AND "sourceGroup" = 'all' AND dimension = 'not_found'
            AND day >= CURRENT_DATE - 30 AND value <> 'Other'
          GROUP BY value ORDER BY hits DESC LIMIT 20`,
        [project.id],
      ),
      this.dataSource.query<{ name: string; fetches: number }[]>(
        `SELECT value AS name, SUM(pageviews)::int AS fetches FROM site_stats_daily
          WHERE "projectId" = $1 AND "sourceGroup" = 'bots' AND dimension = 'crawler'
            AND day >= CURRENT_DATE - 30
          GROUP BY value ORDER BY fetches DESC LIMIT 12`,
        [project.id],
      ),
    ]);
    const search = searchSettingsOf(project.searchSettings);
    const published = project.status === 'PUBLISHED' && Boolean(project.activeDeploymentId);
    const host = project.customDomain ?? `${project.slug}.${this.config.get('core').ROOT_DOMAIN}`;
    const liveUrl = published ? siteOrigin(host, this.config.get('core')) : null;
    const manifest = build.manifest;
    const pagePaths = new Set(manifest?.pages.map((page) => page.path) ?? []);
    const redirected = new Set(redirects.map((redirect) => redirect.fromPath));
    // A broken link the owner already sent somewhere, or that's a page again, is fixed.
    const brokenLinks = brokenRows.filter(
      (row) => !redirected.has(row.path) && !pagePaths.has(row.path),
    );
    const findings =
      build.ok && manifest
        ? runSeoChecks({
            manifest,
            pages: build.pages,
            files,
            settings: project.siteSettings,
            search,
            kind: project.intakeAnswers?.intent?.kind,
            published,
            brokenLinks,
          })
        : [
            {
              id: 'build-broken',
              impact: 'high' as const,
              title: "Your site doesn't load right now",
              detail: 'Nothing can be checked until it builds again.',
              fix: {
                kind: 'ai' as const,
                message: 'My site has a problem that stops it from loading. Please fix it.',
              },
            },
          ];
    const inSearch = new Set(manifest ? searchPages(manifest).map((page) => page.path) : []);
    return {
      checkedAt: new Date().toISOString(),
      published,
      liveUrl,
      findings,
      pages: (manifest?.pages ?? []).map((page) => ({
        path: page.path,
        title: page.title,
        description: page.description ?? null,
        ogImage: page.ogImage ?? null,
        inSearch: inSearch.has(page.path),
      })),
      search,
      redirects: redirects.map((redirect) => ({
        fromPath: redirect.fromPath,
        toPath: redirect.toPath,
        reason: redirect.reason,
        createdAt: redirect.createdAt.toISOString(),
      })),
      brokenLinks,
      crawlers: crawlerRows,
      mapsLink: liveUrl ? `${liveUrl}/?utm_source=gbp` : null,
    };
  }

  /** AS4.3: one page's search title and description, saved to `site.json` through the code store (Undo, History). */
  async updatePage(
    project: ProjectEntity,
    userId: string,
    change: UpdateSeoPageRequest,
    actorUserId?: string,
  ): Promise<void> {
    const files = await this.code.readFiles(project.id);
    const raw = files.get(SITE_MANIFEST_PATH);
    const manifest = raw ? (JSON.parse(raw) as { pages?: Record<string, unknown>[] }) : null;
    const page = manifest?.pages?.find((candidate) => candidate.path === change.path);
    if (!manifest || !page) {
      throw new NotFoundException({
        code: 'PAGE_NOT_FOUND',
        message: 'That page is gone. Refresh and try again.',
      });
    }
    if (change.title !== undefined) page.title = change.title;
    if (change.description !== undefined) {
      if (change.description) page.description = change.description;
      else delete page.description;
    }
    const result = await this.code.applyEdits(
      project.id,
      userId,
      [
        {
          kind: 'write',
          path: SITE_MANIFEST_PATH,
          content: `${JSON.stringify(manifest, null, 2)}\n`,
        },
      ],
      {
        source: 'OWNER',
        ...(actorUserId ? { userId: actorUserId } : {}),
        summary: `Search ${change.title !== undefined && change.description !== undefined ? 'title and description' : change.title !== undefined ? 'title' : 'description'} for ${change.path === '/' ? 'the home page' : change.path}`,
      },
    );
    if (!result.ok && result.code !== 'NOTHING_CHANGED') {
      throw new UnprocessableEntityException({ code: 'NOT_SAVED', message: result.message });
    }
  }
}
