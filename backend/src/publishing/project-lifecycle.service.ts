import { DataLinkService } from '../apps/data-link/data-link.service';
import { type DeletedProject, PROJECT_RESTORE_DAYS } from '@repo/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import sharp from 'sharp';
import { In, IsNull, LessThan, Not, Repository } from 'typeorm';
import { RunAbortService } from '../agent/runs/run-abort.service';
import { SiteScreenshotService } from '../code/build/site-screenshots';
import { SupabaseBackendService } from '../integrations/supabase/supabase-backend.service';
import { CodeStoreService } from '../code/code-store.service';
import { AppConfigService } from '../config/app-config.service';
import {
  AgentRunEntity,
  DeploymentEntity,
  DomainConnectionEntity,
  ProjectEntity,
} from '../database/entities';
import { queueOrngBotKeyRevokes, sealedOrngBotKeys } from '../integrations/orngbot/key-revocation';
import { QUEUE_NAMES } from '../queue/queue-names';
import { REDIS_CLIENT } from '../redis/redis.module';
import { StorageService } from '../storage/storage.service';
import { AccountDeletionHooks } from '../users/account-deletion-hooks';
import { SITE_CACHE_INVALIDATE_CHANNEL } from './deployments.service';
import { deploymentPagePaths } from './page-paths';
import { PROJECT_STORAGE_PURGE_JOB, PROJECT_THUMBNAIL_JOB } from './project-jobs';
import { projectCap } from '../plans/owner-plan';

const DAY_MS = 24 * 60 * 60 * 1000;
const THUMBNAIL_WIDTH = 640;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DATA-DELETION X1: the first storage pass runs once the rows are gone; the second catches files that work already
 * in flight (a publish, a thumbnail, an upload, a stock-photo import) wrote after the first. Presigned uploads expire
 * after 5 minutes and a publish takes about one, so 30 minutes is a wide margin. */
export const STORAGE_PURGE_DELAYS_MS = [5_000, 30 * 60_000] as const;
/** About two hours of retries (30 s doubling), long enough for a row delete to commit or an R2 outage to pass. */
const STORAGE_PURGE_ATTEMPTS = 8;

export interface StoragePurgeJob {
  projectIds: string[];
}

/**
 * docs/archive/MULTI-PROJECT-PLAN.md M1: a site's life after "Delete": it goes offline at once and can be restored for
 * `PROJECT_RESTORE_DAYS`, after which a nightly sweep deletes it for good (rows and storage). Also takes the
 * home-page thumbnails the "Your sites" grid shows (M1.5). Used by the api (delete, restore, list) and the worker
 * (sweep, thumbnails).
 */
@Injectable()
export class ProjectLifecycleService {
  private readonly logger = new Logger(ProjectLifecycleService.name);

  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(DomainConnectionEntity)
    private readonly domains: Repository<DomainConnectionEntity>,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    @InjectRepository(DeploymentEntity)
    private readonly deployments: Repository<DeploymentEntity>,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly aborts: RunAbortService,
    private readonly storage: StorageService,
    private readonly code: CodeStoreService,
    private readonly screenshots: SiteScreenshotService,
    private readonly config: AppConfigService,
    private readonly supabase: SupabaseBackendService,
    // Only in the api (where accounts are deleted); absent in the worker.
    @Optional() private readonly accountHooks?: AccountDeletionHooks,
    // SHARED-DATA-PLAN SD1.3: where it's absent the links still end (below); only the log notes are skipped.
    @Optional() private readonly dataLinks?: DataLinkService,
    // ORNGBOT-CONNECT-PLAN OC2.10: keys of OrngBot connections that go with a purge or an account deletion.
    @Optional() @InjectQueue(QUEUE_NAMES.integrations) private readonly integrationsQueue?: Queue,
  ) {}

  /**
   * M1.1: the site stops being served everywhere straight away (soft-deleted rows are invisible to the sites
   * host), its custom domain is released for use elsewhere, and the AI stops working on it. Its address stays
   * reserved until it's restored or purged, so a restore can't clash with another site. A live site's pages are
   * also purged from Cloudflare (DATA-DELETION X1.3), so they stop showing within seconds.
   */
  async softDelete(project: ProjectEntity): Promise<void> {
    const { ROOT_DOMAIN } = this.config.get('core');
    const connections = await this.domains.find({ where: { projectId: project.id } });
    const siteHost = `${project.slug}.${ROOT_DOMAIN}`;
    const hosts = [
      siteHost,
      ...connections.flatMap((connection) => [connection.hostname, connection.apexHostname]),
    ].filter((host): host is string => Boolean(host));
    const cdnPaths =
      project.status === 'PUBLISHED' && project.activeDeploymentId
        ? deploymentPagePaths(
            (
              await this.deployments.findOne({
                where: { id: project.activeDeploymentId },
                select: { id: true, snapshot: true },
              })
            )?.snapshot,
          )
        : null;

    await this.projects.update(project.id, {
      customDomain: null,
      // A restored site comes back offline; the owner republishes it when they want it live again.
      ...(project.status === 'PUBLISHED'
        ? { status: 'UNPUBLISHED' as const, unpublishReason: 'OWNER' as const }
        : {}),
    });
    if (connections.length > 0) {
      await this.domains.delete({ projectId: project.id });
    }

    await this.runs.update(
      { projectId: project.id, status: In(['QUEUED', 'AWAITING_APPROVAL']) },
      { status: 'CANCELLED', finishedAt: new Date(), pendingApproval: null },
    );
    const running = await this.runs.find({
      where: { projectId: project.id, status: 'RUNNING' },
      select: { id: true },
    });
    await Promise.all(running.map((run) => this.aborts.requestAbort(run.id)));

    // SHARED-DATA-PLAN: a deleted project stops using another's data, and projects using its data use their own again.
    const endedLinks = await this.projects.manager.transaction((manager) =>
      DataLinkService.endLinksInTx(manager, project.id),
    );
    await this.projects.softDelete(project.id);
    await this.dataLinks?.announceEnded(endedLinks, 'deleted', project.id);
    await this.redis.publish(SITE_CACHE_INVALIDATE_CHANNEL, JSON.stringify({ hosts }));
    if (cdnPaths) {
      // Only the site's own address: custom domains point straight at Caddy (DNS only), so Cloudflare holds no
      // copy of them, and our zone's purge token can't purge another zone. A job, so a Cloudflare error never
      // fails the delete; it retries with backoff like a publish's purge.
      await this.publishQueue.add(
        'cdn-purge',
        { hosts: [siteHost], paths: cdnPaths },
        { attempts: 6, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: true },
      );
    }
    this.logger.log(`project.deleted projectId=${project.id}`);
  }

  /**
   * DATA-DELETION X1.1: before an account is deleted (by its owner or an admin), every live site goes offline the
   * way a deleted site does (unpublished, domains released, AI stopped, caches cleared), and the stored files of
   * all its sites, live and already deleted, are queued for removal. The purge job deletes files only once a
   * site's row is gone, so if the account delete that follows fails, nothing is lost. Returns the site ids.
   */
  async retireAccountSites(userId: string): Promise<string[]> {
    // CODE-EXPORT-PLAN CE5.10: outside clean-ups (the GitHub grant) run while the account's rows still exist.
    await this.accountHooks?.emit(userId);
    // OC2.10: the connections go with the account's rows; their keys go back to OrngBot (the sites go offline here).
    await queueOrngBotKeyRevokes(
      this.integrationsQueue,
      await sealedOrngBotKeys(this.projects.manager, { userId }),
    );
    const projects = await this.projects.find({ where: { userId }, withDeleted: true });
    for (const project of projects.filter((row) => !row.deletedAt)) {
      // One at a time: an account has a handful of sites, and each step publishes cache invalidations.
      // eslint-disable-next-line no-await-in-loop
      await this.softDelete(project);
    }
    const ids = projects.map((project) => project.id);
    await this.queueStoragePurge(ids);
    return ids;
  }

  /**
   * DATA-DELETION X1.1-X1.2: queues the removal of these sites' stored files (`assets/<id>/`, `sites/<id>/`): a
   * first pass shortly, and a second one later for files that work already in flight wrote after it. A job, so a
   * slow or failing R2 never blocks or breaks a delete; BullMQ retries it with backoff. Carries ids only.
   */
  async queueStoragePurge(projectIds: string[]): Promise<void> {
    const ids = [...new Set(projectIds)];
    const bad = ids.find((id) => !UUID.test(id));
    if (bad !== undefined) {
      throw new Error(`project_storage_purge.bad_id id=${JSON.stringify(bad)}`);
    }
    if (ids.length === 0) {
      return;
    }
    await this.publishQueue.addBulk(
      STORAGE_PURGE_DELAYS_MS.map((delay) => ({
        name: PROJECT_STORAGE_PURGE_JOB,
        data: { projectIds: ids } satisfies StoragePurgeJob,
        opts: {
          delay,
          attempts: STORAGE_PURGE_ATTEMPTS,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          // Kept in the failed set as the dead letter (reported to Sentry by the processor).
          removeOnFail: false,
        },
      })),
    );
  }

  /**
   * The `project-storage-purge` job (worker): deletes the files of every listed site whose row no longer exists,
   * soft-deleted rows included. A site whose row is still there keeps its files: the delete that queued this may
   * not have committed yet, so the job throws to retry later. If the row never goes (that delete failed), the
   * retries run out and the failure is reported, but the files of a site that still exists are never touched.
   */
  async runStoragePurge(projectIds: string[]): Promise<void> {
    const ids = projectIds.filter((id) => UUID.test(id));
    const remaining = new Set(
      (
        await this.projects.find({
          where: { id: In(ids) },
          withDeleted: true,
          select: { id: true },
        })
      ).map((row) => row.id),
    );
    const gone = ids.filter((id) => !remaining.has(id));
    for (const id of gone) {
      // One site at a time: storage deletes are the slow part, and each prefix is paged anyway.
      // eslint-disable-next-line no-await-in-loop
      await this.storage.deletePrefix('assets', `assets/${id}/`);
      // eslint-disable-next-line no-await-in-loop
      await this.storage.deletePrefix('sites', `sites/${id}/`);
    }
    if (gone.length > 0) {
      this.logger.log(`project.storage_purged projects=${gone.length}`);
    }
    if (remaining.size > 0) {
      throw new Error(
        `project_storage_purge.rows_remain projects=${[...remaining].join(',')}: kept their files, retrying`,
      );
    }
  }

  /** M1.2: brings a deleted site back (offline, as a draft to republish) within the restore window. */
  async restore(userId: string, projectId: string): Promise<ProjectEntity> {
    const project = await this.projects.findOne({
      where: { id: projectId, userId, deletedAt: Not(IsNull()) },
      withDeleted: true,
    });
    if (!project) {
      throw new NotFoundException();
    }
    if (project.deletedAt!.getTime() + PROJECT_RESTORE_DAYS * DAY_MS < Date.now()) {
      throw new GoneException({
        code: 'RESTORE_WINDOW_CLOSED',
        message: `Deleted projects can be restored for ${PROJECT_RESTORE_DAYS} days.`,
      });
    }
    const cap = await projectCap(this.projects.manager, this.config, userId);
    if (cap !== null && (await this.projects.count({ where: { userId } })) >= cap) {
      throw new ConflictException({
        code: 'PROJECT_LIMIT_REACHED',
        message: `You can have up to ${cap} projects. Delete one to restore this one.`,
      });
    }
    await this.projects.restore(project.id);
    this.logger.log(`project.restored projectId=${project.id}`);
    return this.projects.findOneOrFail({ where: { id: project.id } });
  }

  /** M2.4: the owner's deleted sites still in the restore window, newest first. */
  async listDeleted(userId: string): Promise<DeletedProject[]> {
    const rows = await this.projects.find({
      where: { userId, deletedAt: Not(IsNull()) },
      withDeleted: true,
      order: { deletedAt: 'DESC' },
    });
    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        deletedAt: row.deletedAt!.toISOString(),
        restoreUntil: new Date(
          row.deletedAt!.getTime() + PROJECT_RESTORE_DAYS * DAY_MS,
        ).toISOString(),
      }))
      .filter((row) => Date.parse(row.restoreUntil) > Date.now());
  }

  /**
   * M1.3 (nightly, worker): sites deleted more than the window ago are removed for good: the row, which cascades
   * to everything keyed by it (code, versions, chats, leads, assets, deployments), and then, through the
   * `project-storage-purge` job, their stored files (uploads, thumbnails, rendered deployments).
   */
  async purgeExpired(): Promise<number> {
    const expired = await this.projects.find({
      where: { deletedAt: LessThan(new Date(Date.now() - PROJECT_RESTORE_DAYS * DAY_MS)) },
      withDeleted: true,
      select: { id: true },
    });
    for (const { id } of expired) {
      // One site at a time: a low-frequency nightly job, and storage deletes are the slow part.
      // eslint-disable-next-line no-await-in-loop
      await this.purge(id);
    }
    return expired.length;
  }

  /** Removes a (soft-deleted) site for good: the row and everything keyed by it, and its stored files through the
   * `project-storage-purge` job (DATA-DELETION X1.2: an R2 error can no longer stop the nightly sweep). The job is
   * queued first: it waits for the row to be gone, so the files can't be orphaned between the two steps. Also
   * ADMIN-PLAN A3.7's hard delete, which soft-deletes first so the site goes offline and frees its domain. */
  async purge(projectId: string): Promise<void> {
    await this.queueStoragePurge([projectId]);
    // OC2.10: read before the row goes (its OrngBot connection cascades), given back once it's gone.
    const orngbotKeys = await sealedOrngBotKeys(this.projects.manager, { projectId });
    // EXTERNAL-BACKEND-PLAN EB6.3: its Supabase stops asking us to send emails.
    await this.supabase.letGo(projectId);
    await this.projects.delete(projectId);
    await queueOrngBotKeyRevokes(this.integrationsQueue, orngbotKeys);
    this.logger.log(`project.purged projectId=${projectId}`);
  }

  /** M1.5: asks the worker for a fresh thumbnail (deduplicated per site while one is pending). */
  async requestThumbnail(projectId: string): Promise<void> {
    await this.publishQueue.add(
      PROJECT_THUMBNAIL_JOB,
      { projectId },
      { jobId: `thumbnail-${projectId}`, delay: 2_000, removeOnComplete: true, removeOnFail: true },
    );
  }

  /** M1.5 (worker): screenshots the home page at desktop width and stores it next to the site's uploads. */
  async captureThumbnail(projectId: string): Promise<void> {
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project?.codeVersionId) {
      return;
    }
    const shots = await this.screenshots.capture(
      await this.code.buildCurrent(projectId, 'static'),
      '/',
      { mobile: false },
    );
    if (!shots) {
      return;
    }
    // The top of the page at 16:10, like a browser window.
    const image = await sharp(shots.desktop)
      .resize({ width: THUMBNAIL_WIDTH, height: 400, fit: 'cover', position: 'top' })
      .webp({ quality: 78 })
      .toBuffer();
    const key = `assets/${projectId}/_site/thumbnail-${project.contentVersion}.webp`;
    await this.storage.putObject('assets', key, image, 'image/webp');
    await this.projects.update(projectId, { thumbnailUrl: this.storage.publicUrl(key) });
  }
}
