import type { AppDefinition } from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { HostResolverService } from '../../site-host/host-resolver.service';

/** The live site a `/_api` request is for, with what it published. */
export interface AppSite {
  /** The project whose data the App API serves: the site's own, or its data home's (SHARED-DATA-PLAN SD3). */
  projectId: string;
  /** SD3: the site's own project when it uses another project's data. */
  siteProjectId?: string;
  deploymentId: string;
  /** The published app definition: the App API enforces this, never the draft. */
  definition: AppDefinition;
  host: string;
  /** `<slug>.ROOT_DOMAIN` (Turnstile works) rather than an owner's custom domain. */
  platformHost: boolean;
  /** PROTOTYPE-QUALITY-PLAN PQ2.5: the builder's preview (test orders: never emailed, charged or taking stock), or
   * the published site. Missing means live. */
  env?: 'live' | 'preview';
}

interface Published {
  definition: AppDefinition | null;
  /** The account isn't suspended. */
  active: boolean;
  expiresAt: number;
}

/** The definition never changes for a deployment; the account's suspension can, so entries live a minute. */
const TTL_MS = 60_000;
const MAX_ENTRIES = 500;

/**
 * DYNAMIC-SITES-PLAN §3.3 steps 1–2: host → live site → published app definition. The project comes from the host only,
 * never from the request. A site without a live deployment, without an app, or whose account is suspended has no App
 * API (404).
 *
 * Reads a few public columns of OrngPages' own tables (projects, deployments, users); in production this process
 * connects as the app role, which migration 034 grants exactly those columns (§3.4).
 */
@Injectable()
export class AppSiteService {
  private readonly published = new Map<string, Published>();

  constructor(
    private readonly hosts: HostResolverService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** Authorization for interactive apps must use today's deployment and host binding, not a cached policy. */
  async resolveCurrent(rawHost: string | undefined): Promise<AppSite | null> {
    const known = await this.resolve(rawHost);
    if (!known) return null;
    const host = this.hosts.normalize(rawHost!);
    const platform = this.hosts.isPlatformHost(rawHost!);
    const rows = await this.dataSource.query<
      {
        id: string;
        definition: AppDefinition | null;
        dataHomeId: string | null;
        userId: string;
      }[]
    >(
      `SELECT d.id, d."appDefinition" AS definition, p."dataHomeId", p."userId" FROM projects p
       JOIN deployments d ON d.id=p."activeDeploymentId" AND d."projectId"=p.id
       JOIN users u ON u.id=p."userId"
       WHERE p.id=$1 AND p.status='PUBLISHED' AND p."deletedAt" IS NULL
         AND u."suspendedAt" IS NULL
         AND (($2::boolean AND p.slug=$3) OR (NOT $2::boolean AND lower(p."customDomain")=$4))`,
      [known.projectId, platform, host.split('.')[0], host],
    );
    const current = rows[0];
    if (!current?.definition) return null;
    const site = { ...known, deploymentId: current.id, definition: current.definition };
    return current.dataHomeId ? this.withDataHome(site, current.dataHomeId, current.userId) : site;
  }

  /**
   * SHARED-DATA-PLAN SD3: a site that uses another project's data runs on its home's **published** data setup (lists,
   * rules, accounts, actions, data settings) and the home's live data; its pages and AI tasks stay its own. Null (no
   * App API) while the home isn't published, is another account's or is gone.
   */
  private async withDataHome(
    site: AppSite,
    homeId: string,
    userId: string,
  ): Promise<AppSite | null> {
    const [home] = await this.dataSource.query<{ definition: AppDefinition | null }[]>(
      `SELECT d."appDefinition" AS definition FROM projects h
       JOIN deployments d ON d.id=h."activeDeploymentId" AND d."projectId"=h.id
       JOIN users u ON u.id=h."userId"
       WHERE h.id=$1 AND h."userId"=$2 AND h.status='PUBLISHED' AND h."deletedAt" IS NULL
         AND u."suspendedAt" IS NULL`,
      [homeId, userId],
    );
    if (!home?.definition) return null;
    return {
      ...site,
      projectId: homeId,
      siteProjectId: site.projectId,
      definition: withHomeData(site.definition, home.definition),
    };
  }

  async resolve(rawHost: string | undefined): Promise<AppSite | null> {
    if (!rawHost) {
      return null;
    }
    const resolved = await this.hosts.resolve(rawHost);
    if (
      !resolved ||
      resolved.redirectTo ||
      resolved.status !== 'PUBLISHED' ||
      !resolved.liveDeploymentId
    ) {
      return null;
    }
    const published = await this.load(resolved.projectId, resolved.liveDeploymentId);
    if (!published.definition || !published.active) {
      return null;
    }
    return {
      projectId: resolved.projectId,
      deploymentId: resolved.liveDeploymentId,
      definition: published.definition,
      host: this.hosts.normalize(rawHost),
      platformHost: this.hosts.isPlatformHost(rawHost),
    };
  }

  private async load(projectId: string, deploymentId: string): Promise<Published> {
    const cached = this.published.get(deploymentId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
    const [row] = (await this.dataSource.query(
      `SELECT d."appDefinition" AS definition, u."suspendedAt" IS NULL AS "active"
         FROM deployments d
         JOIN projects p ON p.id = d."projectId"
         JOIN users u ON u.id = p."userId"
        WHERE d.id = $1 AND d."projectId" = $2`,
      [deploymentId, projectId],
    )) as { definition: AppDefinition | null; active: boolean }[];
    const entry: Published = {
      definition: row?.definition ?? null,
      active: row?.active ?? false,
      expiresAt: Date.now() + TTL_MS,
    };
    this.published.delete(deploymentId);
    this.published.set(deploymentId, entry);
    if (this.published.size > MAX_ENTRIES) {
      this.published.delete(this.published.keys().next().value!);
    }
    return entry;
  }
}

/** SD3: a linked site's definition: its home's data setup with its own AI tasks. */
export function withHomeData(own: AppDefinition, home: AppDefinition): AppDefinition {
  return {
    schema: home.schema,
    settings: home.settings,
    ...(home.auth ? { auth: home.auth } : {}),
    ...(home.actions ? { actions: home.actions } : {}),
    ...(own.ai ? { ai: own.ai } : {}),
  };
}
