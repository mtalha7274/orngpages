import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { SiteRedirectEntity, type SiteRedirectReason } from '../../database/entities';
import {
  mergeRedirects,
  pagePaths,
  pageRenames,
  recordMoves,
  type Redirect,
  redirectLoops,
} from './redirect-rules';

/** A path as stored: leading slash, no query, fragment or trailing slash, plain characters. */
export function normalizePath(value: string): string | null {
  const path = value.trim().split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  return path.startsWith('/') && path.length <= 200 && /^[\w\-./~%]+$/.test(path) ? path : null;
}

/**
 * ANALYTICS-SEO-PLAN AS1.7: keeps each site's redirects. Renamed pages are found when `site.json` is saved, changed
 * product (record) links when the live site is rendered. The list ships with each render (the deployment manifest),
 * and the sites host answers 301 from it before a 404.
 */
@Injectable()
export class SiteRedirectsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Called inside the code save's transaction when `site.json` changed. Returns the redirects it added. */
  async onSiteJsonSaved(
    manager: EntityManager,
    projectId: string,
    before: string | null,
    after: string,
  ): Promise<Redirect[]> {
    const renames = pageRenames(before, after);
    await this.update(
      manager,
      projectId,
      renames.map(({ fromPath, toPath }) => ({ fromPath, toPath, reason: 'rename' as const })),
      pagePaths(after),
    );
    return renames;
  }

  /** At render time: records whose page address changed since the last render (`path → record id` maps). */
  async onRecordPages(
    projectId: string,
    before: Record<string, string> | undefined,
    after: Record<string, string>,
  ): Promise<void> {
    const moves = recordMoves(before, after);
    if (moves.length === 0) {
      return;
    }
    await this.dataSource.transaction((manager) =>
      this.update(
        manager,
        projectId,
        moves.map((move) => Object.assign(move, { reason: 'slug' as const })),
        Object.keys(after),
      ),
    );
  }

  /** AS1.7.6: every redirect, for the SEO page. */
  async list(projectId: string): Promise<SiteRedirectEntity[]> {
    return this.dataSource.getRepository(SiteRedirectEntity).find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * AS1.7.6: the owner sends an old address to a page. `livePaths` are the site's pages (an address that is a page
   * can't redirect). Returns a reason it was refused, or null.
   */
  async addOwner(
    projectId: string,
    redirect: Redirect,
    livePaths: string[],
  ): Promise<string | null> {
    const from = normalizePath(redirect.fromPath);
    const to = normalizePath(redirect.toPath);
    if (!from || !to) {
      return 'Use addresses that start with /, like /old-page.';
    }
    if (livePaths.includes(from)) {
      return `${from} is a page on your site, so it can't send visitors elsewhere.`;
    }
    const existing = await this.list(projectId);
    if (redirectLoops(existing, { fromPath: from, toPath: to })) {
      return 'That would send visitors round in a circle.';
    }
    await this.dataSource.transaction((manager) =>
      this.update(manager, projectId, [{ fromPath: from, toPath: to, reason: 'owner' }], livePaths),
    );
    return null;
  }

  async remove(projectId: string, fromPath: string): Promise<boolean> {
    const result = await this.dataSource
      .getRepository(SiteRedirectEntity)
      .delete({ projectId, fromPath });
    return (result.affected ?? 0) > 0;
  }

  /** What a render ships to the sites host. */
  async forRender(projectId: string): Promise<Redirect[]> {
    const rows = await this.dataSource.getRepository(SiteRedirectEntity).find({
      where: { projectId },
      select: { fromPath: true, toPath: true },
      order: { createdAt: 'ASC' },
    });
    return rows.map(({ fromPath, toPath }) => ({ fromPath, toPath }));
  }

  private async update(
    manager: EntityManager,
    projectId: string,
    added: (Redirect & { reason: SiteRedirectReason })[],
    livePaths: string[],
  ): Promise<void> {
    const repo = manager.getRepository(SiteRedirectEntity);
    // Serialises concurrent changes to one site's list (a save and a render at once).
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext('site_redirects:' || $1))`, [
      projectId,
    ]);
    const existing = await repo.find({ where: { projectId } });
    if (existing.length === 0 && added.length === 0) {
      return;
    }
    const next = mergeRedirects(existing, added, livePaths);
    const keep = new Set(next.map((redirect) => redirect.fromPath));
    const gone = existing.filter((redirect) => !keep.has(redirect.fromPath));
    if (gone.length > 0) {
      await repo.delete(gone.map((redirect) => ({ projectId, fromPath: redirect.fromPath })));
    }
    const changed = next.filter((redirect) => {
      const before = existing.find((old) => old.fromPath === redirect.fromPath);
      return !before || before.toPath !== redirect.toPath || before.reason !== redirect.reason;
    });
    if (changed.length > 0) {
      await repo.upsert(
        changed.map((redirect) => ({
          projectId,
          fromPath: redirect.fromPath,
          toPath: redirect.toPath,
          reason: redirect.reason as SiteRedirectReason,
          createdAt: redirect.createdAt,
        })),
        ['projectId', 'fromPath'],
      );
    }
  }
}
