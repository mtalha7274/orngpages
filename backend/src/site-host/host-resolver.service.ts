import { RESERVED_SLUGS, type ProjectStatus } from '@repo/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { DeploymentEntity, DomainConnectionEntity, ProjectEntity } from '../database/entities';
import { siteOrigin } from '../projects/live-url';
import { slugRedirectKey } from '../projects/slug-redirect';
import { REDIS_CLIENT } from '../redis/redis.module';

export interface ResolvedSite {
  projectId: string;
  status: ProjectStatus;
  slug: string;
  /** Set when `host` should 301 elsewhere instead of being served directly (B10.3.7): the
   * `{slug}.ROOT_DOMAIN` of a project with a connected custom domain. */
  redirectTo: string | null;
  liveDeploymentId: string | null;
  /** Where the live files are: the deployment's own prefix, or its latest data refresh (`…/r<revision>/`, DY2.4). */
  liveStoragePrefix: string | null;
  /** DY2.4: names what's at `liveStoragePrefix` for caches and ETags (`<deploymentId>` or `<deploymentId>:r<rev>`).
   * Missing in entries cached before it existed. */
  liveContentKey?: string | null;
}

const REDIS_TTL_SECONDS = 300;

/**
 * DYNAMIC-SITES-PLAN DY3.1: only these columns are read, because the `apps` process resolves hosts as `orngpages_app`,
 * which may read just these (column grants in the order-tables migration), never secrets like the leads link token.
 */
const PROJECT_COLUMNS = {
  id: true,
  slug: true,
  status: true,
  customDomain: true,
  activeDeploymentId: true,
  deletedAt: true,
} as const;
const DEPLOYMENT_COLUMNS = {
  id: true,
  storagePrefix: true,
  contentPrefix: true,
  dataRevision: true,
} as const;
const LOCAL_TTL_MS = 60_000;

/** `HostResolver` (B10.3.1-2): in-process LRU (60s) → Redis `host:{host}` (5m) → DB, invalidated by
 * `site-cache:invalidate` pub/sub. */
@Injectable()
export class HostResolverService {
  private readonly local = new Map<string, { value: ResolvedSite | null; expiresAt: number }>();

  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    @InjectRepository(DomainConnectionEntity)
    private readonly domainConnections: Repository<DomainConnectionEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: AppConfigService,
  ) {}

  /** B10.3.1: lowercase, strip port and a trailing dot. */
  normalize(rawHost: string): string {
    return rawHost.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  }

  /** Whether `rawHost` is one of ours (`{slug}.ROOT_DOMAIN`) rather than an owner's custom domain. Turnstile
   * only works on the hostnames listed on its key, which can't include every customer domain (OPEN-ISSUES O32). */
  isPlatformHost(rawHost: string): boolean {
    return this.normalize(rawHost).endsWith(`.${this.config.get('core').ROOT_DOMAIN}`);
  }

  async resolve(rawHost: string): Promise<ResolvedSite | null> {
    const host = this.normalize(rawHost);
    const cached = this.local.get(host);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const redisKey = `host:${host}`;
    // B14.4.3: a Redis outage falls back to resolving straight from Postgres for every request instead of
    // 500ing every site — slower, but every published site stays reachable. `set()` failures are swallowed
    // the same way: the next request just falls back again rather than losing the request in flight.
    const cachedJson = await this.redis.get(redisKey).catch(() => null);
    if (cachedJson !== null) {
      const value = cachedJson === 'null' ? null : (JSON.parse(cachedJson) as ResolvedSite);
      this.local.set(host, { value, expiresAt: Date.now() + LOCAL_TTL_MS });
      return value;
    }

    const value = await this.resolveFromDb(host);
    await this.redis
      .set(redisKey, JSON.stringify(value), 'EX', REDIS_TTL_SECONDS)
      .catch(() => undefined);
    this.local.set(host, { value, expiresAt: Date.now() + LOCAL_TTL_MS });
    return value;
  }

  private async resolveFromDb(host: string): Promise<ResolvedSite | null> {
    const core = this.config.get('core');
    const { ROOT_DOMAIN } = core;
    let project: ProjectEntity | null;

    if (host === ROOT_DOMAIN || host === `www.${ROOT_DOMAIN}`) {
      return null;
    }
    if (host.endsWith(`.${ROOT_DOMAIN}`)) {
      const slug = host.slice(0, -(ROOT_DOMAIN.length + 1));
      if (RESERVED_SLUGS.has(slug)) {
        return null;
      }
      project = await this.projects.findOne({ where: { slug }, select: PROJECT_COLUMNS });
      if (!project) {
        // B4.2.5: a recently changed address 301s to the site's current one.
        const movedTo = await this.redis.get(slugRedirectKey(slug)).catch(() => null);
        const moved = movedTo
          ? await this.projects.findOne({ where: { id: movedTo }, select: PROJECT_COLUMNS })
          : null;
        if (moved) {
          return {
            projectId: moved.id,
            status: moved.status,
            slug: moved.slug,
            redirectTo: siteOrigin(moved.customDomain ?? `${moved.slug}.${ROOT_DOMAIN}`, core),
            liveDeploymentId: null,
            liveStoragePrefix: null,
          };
        }
      }
      if (project?.customDomain) {
        // B10.3.7: the subdomain of a project with a connected custom domain redirects to it.
        return {
          projectId: project.id,
          status: project.status,
          slug: project.slug,
          redirectTo: siteOrigin(project.customDomain, core),
          liveDeploymentId: null,
          liveStoragePrefix: null,
        };
      }
    } else {
      project = await this.projects.findOne({
        where: { customDomain: host },
        select: PROJECT_COLUMNS,
      });
      if (!project) {
        // Apex ↔ www canonical redirect (B10.3.7, B12.1.3): the connection is always stored keyed by its
        // `www.` hostname, so the bare apex needs its own lookup to redirect there.
        const apexConnection = await this.domainConnections.findOne({
          where: { apexHostname: host, status: 'CONNECTED' },
          select: { id: true, projectId: true, hostname: true, redirectApexToWww: true },
        });
        if (apexConnection?.redirectApexToWww) {
          const apexProject = await this.projects.findOne({
            where: { id: apexConnection.projectId },
            select: PROJECT_COLUMNS,
          });
          return {
            projectId: apexConnection.projectId,
            status: apexProject?.status ?? 'DRAFT',
            slug: apexProject?.slug ?? '',
            redirectTo: siteOrigin(apexConnection.hostname, core),
            liveDeploymentId: null,
            liveStoragePrefix: null,
          };
        }
      }
    }
    if (!project) {
      return null;
    }

    const live = project.activeDeploymentId
      ? await this.deployments.findOne({
          where: { id: project.activeDeploymentId },
          select: DEPLOYMENT_COLUMNS,
        })
      : null;
    return {
      projectId: project.id,
      status: project.status,
      slug: project.slug,
      redirectTo: null,
      liveDeploymentId: live?.id ?? null,
      liveStoragePrefix: live ? (live.contentPrefix ?? live.storagePrefix) : null,
      // The re-render's folder (`r<revision>` or `r<revision>-<host>`, AS1.1), so a new one is never served from
      // the cache of the last.
      liveContentKey: live
        ? live.contentPrefix
          ? `${live.id}:${live.contentPrefix.split('/').findLast(Boolean)}`
          : live.id
        : null,
    };
  }

  /** Called on a `site-cache:invalidate` pub/sub message (B10.3.2). */
  invalidate(host: string): void {
    const normalized = this.normalize(host);
    this.local.delete(normalized);
    void this.redis.del(`host:${normalized}`);
  }
}
