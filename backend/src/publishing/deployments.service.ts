import { createHash } from 'node:crypto';
import { SECTION_SCHEMA_VERSION } from '@repo/shared';
import type { Deployment } from '@repo/shared/publish';
import {
  APP_DATA_PATH,
  type AppDefinition,
  type AppDemoData,
  dataShape,
  demoReadable,
  isSampleMode,
} from '@repo/shared/app';
import { ProjectLogService } from '../project-log/project-log.service';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { DataSource, In, IsNull, LessThan, MoreThan, Not, Repository } from 'typeorm';
import { AssetsService } from '../assets/assets.service';
import { SiteBuildService } from '../code/build/site-build.service';
import { CodeStoreService } from '../code/code-store.service';
import { extractForms } from '../code/publish/render-code-site';
import { SupabaseSignInService } from '../integrations/supabase/supabase-sign-in.service';
import { OrngBotIntegrationService } from '../integrations/orngbot/orngbot-integration.service';
import { AppConfigService } from '../config/app-config.service';
import { withTx } from '../database/with-tx';
import { siteOrigin } from '../projects/live-url';
import {
  CodeVersionEntity,
  DeploymentEntity,
  ProjectEntity,
  type Actor,
} from '../database/entities';
import { ProjectAccess, ProjectTeamEvents } from '../edition/ports';
import { EventBus } from '../events/event-bus.service';
import { NotificationsService } from '../notifications/notifications.service';
import { lockProject } from '../database/lock-project';
import { QUEUE_NAMES } from '../queue/queue-names';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AppDataService } from '../apps/app-data.service';
import { storageKeys, StorageService } from '../storage/storage.service';
import { CDN_PURGER, type CdnPurger } from './cdn-purger';
import { deploymentPagePaths, SITE_ICON_PATHS } from './page-paths';
import { toDeploymentResponse } from './deployment-mapper';
import { PublishLock } from './publish-lock';
import { PROJECT_THUMBNAIL_JOB, queueSiteRerender } from './project-jobs';
import { PublishReadinessService } from './publish-readiness.service';
import { publishOutcomes, publishSeconds } from '../observability/metrics';
import {
  type DeploymentManifest,
  readManifest,
  recordIdsOf,
  renderAndUploadDeployment,
} from './render-deployment';
import { SiteRedirectsService } from '../seo/redirects/site-redirects.service';
import type { SiteSeoInput } from '../code/publish/render-code-site';
import { INDEXNOW_JOB, submittableHost } from '../seo/indexnow';
import { liveSeoInput } from '../seo/render/live-seo-input';
import { searchSettingsOf } from '../seo/render/search-files';
import { PublishSafety } from '../edition/ports';

export const SITE_CACHE_INVALIDATE_CHANNEL = 'site-cache:invalidate';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Publish pipeline orchestration (B10.2, B10.5): readiness-gated deployment creation on the api process,
 * the render/upload/go-live job on the worker, unpublish and live-data refreshes. */
@Injectable()
export class DeploymentsService {
  private readonly logger = new Logger(DeploymentsService.name);

  constructor(
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(CDN_PURGER) private readonly cdnPurger: CdnPurger,
    private readonly readiness: PublishReadinessService,
    private readonly assetsService: AssetsService,
    private readonly lock: PublishLock,
    private readonly config: AppConfigService,
    private readonly events: EventBus,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly code: CodeStoreService,
    private readonly siteBuilder: SiteBuildService,
    private readonly access: ProjectAccess,
    @InjectRepository(CodeVersionEntity)
    private readonly codeVersions: Repository<CodeVersionEntity>,
    private readonly appData: AppDataService,
    private readonly redirects: SiteRedirectsService,
    private readonly orngbot: OrngBotIntegrationService,
    private readonly supabaseSignIn: SupabaseSignInService,
    private readonly safety: PublishSafety,
    // SHARED-DATA-PLAN SD5: absent where no log is kept; a home's publish then tells no linked project.
    @Optional() private readonly log?: ProjectLogService,
    // TEAMS-PLAN TM7: the hosted product emails the owner about a member's publish; nothing self-hosted.
    @Optional() private readonly teamEvents?: ProjectTeamEvents,
  ) {}

  private hostFor(project: Pick<ProjectEntity, 'slug' | 'customDomain'>): string {
    return project.customDomain ?? `${project.slug}.${this.config.get('core').ROOT_DOMAIN}`;
  }

  /** `/deployments/:id` isn't nested under `:projectId` (F9.4) — load both rows and check the person may see the
   * project (`ProjectAccess`, TEAMS-PLAN TM1) here instead of via `ProjectAccessGuard`. */
  private async loadOwned(
    deploymentId: string,
    userId: string,
  ): Promise<{ deployment: DeploymentEntity; project: ProjectEntity }> {
    const deployment = await this.deployments.findOne({ where: { id: deploymentId } });
    if (!deployment) {
      throw new NotFoundException();
    }
    const grant = await this.access.grant(userId, deployment.projectId);
    if (!grant?.rights.has('view')) {
      throw new NotFoundException();
    }
    return { deployment, project: grant.project };
  }

  async getForOwner(deploymentId: string, userId: string): Promise<Deployment> {
    const { deployment, project } = await this.loadOwned(deploymentId, userId);
    return toDeploymentResponse(deployment, project, this.config);
  }

  /** `POST /projects/:projectId/deployments` (B10.2.1). */
  async create(
    project: ProjectEntity,
    triggeredBy: Actor,
    actorUserId: string | null = null,
  ): Promise<Deployment> {
    // B15.4.6: a `pnpm ops:takedown`'d project stays offline until an operator clears it by hand — the
    // owner's own re-publish attempts (HTTP route and the `publish_site` chat tool both funnel through here)
    // must not be able to undo a moderation action.
    if (project.unpublishReason === 'TAKEDOWN') {
      throw new UnprocessableEntityException({
        code: 'TAKEN_DOWN',
        message: 'This project was taken offline for a policy violation and cannot be republished.',
      });
    }

    const result = await this.readiness.check(project);
    if (result.blocking.length > 0) {
      throw new UnprocessableEntityException({
        code: 'NOT_READY',
        message: result.blocking[0]!,
        details: { blocking: result.blocking },
      });
    }

    const existing = await this.deployments.findOne({
      where: {
        projectId: project.id,
        contentVersion: project.contentVersion,
        status: In(['QUEUED', 'BUILDING']),
      },
      order: { createdAt: 'DESC' },
    });
    if (existing) {
      // Idempotent: if a previous request created this row but crashed or lost its connection before the
      // job was actually enqueued, this re-adds it under the same job id rather than leaving the row stuck
      // in `QUEUED` forever. BullMQ no-ops `add()` for a job id that's already queued.
      await this.publishQueue.add(
        'publish',
        { deploymentId: existing.id },
        { jobId: `publish-${existing.id}` },
      );
      return toDeploymentResponse(existing, project, this.config);
    }

    // CODE-SITE-PLAN C7: the site is code; publish its current files (converting a section-era site first).
    await this.code.ensureCode(project.id);
    const codeFiles = await this.code.readFiles(project.id);
    const codeBuild = await this.code.buildCurrent(project.id);
    // SECURITY-FIXES-PLAN SF1.1: the scam check, after readiness and before anything is queued. A held or blocked
    // publish throws here, so the live version is never touched.
    await this.safety.checkPublish(project, {
      manifest: codeBuild.manifest,
      pages: codeBuild.pages,
      app: codeBuild.ok ? codeBuild.app : null,
      files: codeFiles,
    });
    const forms = extractForms(Object.values(codeBuild.pages));
    // Settings/SEO images (logo, share image) for the business JSON-LD; the pages carry their own image URLs.
    const assets = await this.assetsService.resolveForPage(
      project.id,
      project.siteSettings,
      project.seo,
      [],
    );

    const previousLive = project.activeDeploymentId
      ? await this.deployments.findOne({ where: { id: project.activeDeploymentId } })
      : null;
    const changeSetRows = await this.codeVersions.find({
      where: {
        projectId: project.id,
        contentVersion: MoreThan(previousLive?.contentVersion ?? 0),
        revertedAt: IsNull(),
        source: In(['AI', 'OWNER']),
      },
      order: { createdAt: 'ASC' },
    });

    const deployment = await this.deployments.save(
      this.deployments.create({
        projectId: project.id,
        status: 'QUEUED',
        // TEAMS-PLAN TM1.3: who pressed Publish, when it isn't the owner's own account.
        actorUserId,
        contentVersion: project.contentVersion,
        snapshot: {
          theme: project.theme,
          siteSettings: project.siteSettings,
          seo: project.seo,
          sections: [],
          assets,
          schemaVersion: SECTION_SCHEMA_VERSION,
          code: Object.fromEntries(codeFiles),
          forms,
        },
        codeVersionId: project.codeVersionId,
        // DYNAMIC-SITES-PLAN DY1.3: what the App API enforces once this goes live. A build that fails (including its
        // access tests, DY1.6) fails the publish job, so an unsafe schema never goes live.
        appDefinition: codeBuild.ok ? codeBuild.app : null,
        triggeredBy,
        changeSummaries: changeSetRows.map((changeSet) => changeSet.summary),
        isRollback: false,
      }),
    );

    await this.noteLinkedProjects(project, deployment.appDefinition).catch((error: unknown) =>
      this.logger.warn(`deploy.linked_note_failed projectId=${project.id} ${String(error)}`),
    );
    await this.publishQueue.add(
      'publish',
      { deploymentId: deployment.id },
      // BullMQ job ids can't contain `:` (unlike a Redis key), hence the dash rather than the `publish:{id}`
      // form the plan describes.
      { jobId: `publish-${deployment.id}` },
    );
    return toDeploymentResponse(deployment, project, this.config);
  }

  /**
   * SHARED-DATA-PLAN SD5: a home going live with a setup that lacks a list or a role a linked project's pages use
   * breaks those pages on the linked live site; its log says so (the home's publish isn't held up for it).
   */
  private async noteLinkedProjects(
    project: ProjectEntity,
    definition: AppDefinition | null,
  ): Promise<void> {
    if (!this.log) return;
    const linked = await this.dataSource.query<
      { id: string; schema: string | null; auth: string | null }[]
    >(
      `SELECT g.id,
              (SELECT content FROM project_files WHERE "projectId" = g.id AND path = 'app/schema.json') AS schema,
              (SELECT content FROM project_files WHERE "projectId" = g.id AND path = 'app/auth.json') AS auth
         FROM projects g WHERE g."dataHomeId" = $1 AND g."userId" = $2 AND g."deletedAt" IS NULL`,
      [project.id, project.userId],
    );
    for (const guest of linked) {
      const needs = dataShape(guest.schema, guest.auth);
      const collections = Object.keys(definition?.schema?.collections ?? {});
      const roles = definition?.auth?.roles ?? [];
      const missing = [
        ...needs.collections.filter((name) => !collections.includes(name)),
        ...needs.roles.filter((role) => !roles.includes(role)).map((role) => `the ${role} role`),
      ];
      if (missing.length === 0) continue;
      // eslint-disable-next-line no-await-in-loop -- a few linked projects at most
      await this.log.append(
        { id: guest.id, userId: project.userId },
        {
          author: 'SYSTEM',
          kind: 'MESSAGE',
          text: `${project.name} was published without ${missing.join(', ')}, which pages here use. On the live site those parts stop working until they're updated here or ${project.name} has them again.`,
        },
      );
    }
  }

  /**
   * The data a render uses. BUILDER-ENHANCEMENTS K4: an app published while still on sample data (`app/data.json` in
   * its code) is a demo: its pages show the owner's content to everyone and carry the sample data for the kit's local
   * mode, so visitors try it with the samples and nothing they change reaches the server.
   */
  private async renderData(
    projectId: string,
    deployment: DeploymentEntity,
  ): Promise<{ app: Awaited<ReturnType<AppDataService['renderInput']>>; demo?: AppDemoData }> {
    const definition = deployment.appDefinition;
    if (!definition?.schema || !isSampleMode(deployment.snapshot.code?.[APP_DATA_PATH])) {
      return { app: await this.appData.renderInput(projectId, definition) };
    }
    const readable = { ...definition, schema: demoReadable(definition.schema) };
    return {
      app: await this.appData.renderInput(projectId, readable),
      demo: await this.appData.demoData(projectId, definition),
    };
  }

  /** The worker-side job body (B10.2.2-5): render, upload, then go live. A failure never touches the
   * previously-live deployment. */
  async runPublishJob(deploymentId: string): Promise<void> {
    const deployment = await this.deployments.findOneOrFail({ where: { id: deploymentId } });
    const release = await this.lock.acquire(deployment.projectId);
    if (!release) {
      // Another publish is already in flight for this project; BullMQ retries with backoff.
      throw new Error(`publish-lock already held for project ${deployment.projectId}`);
    }
    // Read under the lock, so an address change that queued a re-render meanwhile finds this render (AS1.1).
    const project = await this.projects.findOneOrFail({ where: { id: deployment.projectId } });
    const host = this.hostFor(project);
    try {
      const startedAt = Date.now();
      publishSeconds.observe(
        { phase: 'queue_wait' },
        (startedAt - deployment.createdAt.getTime()) / 1000,
      );
      await this.deployments.update(deployment.id, { status: 'BUILDING' });
      await this.events.publishProject(project, {
        type: 'deployment.updated',
        projectId: project.id,
        deploymentId: deployment.id,
        status: 'BUILDING',
      });

      const { app, demo } = await this.renderData(project.id, deployment);
      const previous = await this.liveManifest(project.activeDeploymentId);
      // AS1.7.3: products whose link changed since the live render keep their old link working.
      await this.redirects.onRecordPages(project.id, previous?.recordIds, recordIdsOf(app));
      const timings = await renderAndUploadDeployment(
        this.storage,
        {
          projectId: project.id,
          deploymentId: deployment.id,
          contentVersion: deployment.contentVersion,
          snapshot: deployment.snapshot,
          siteUrl: siteOrigin(host, this.config.get('core')),
          // CLONE-IMPORT-PLAN LF4.3: the owner's own address when they set one.
          formEndpoint: project.formEndpointUrl ?? '/_forms/contact',
          turnstileSiteKey: this.config.get('spam').TURNSTILE_SITE_KEY,
          app,
          redirects: await this.redirects.forRender(project.id),
          seo: this.seoInput(project, deployment.snapshot, previous),
          assistant: await this.orngbot.forRender(project),
          reportLink: await this.safety.reportLink(project, host),
          demo,
          country: project.intakeAnswers.country,
        },
        this.siteBuilder,
      );
      const storagePrefix = storageKeys.siteDeployment(project.id, deployment.id);
      // DY2.4: the data revision these pages were rendered with; a later data change re-renders from here.
      // AS1.1: and the address they name; a later address change re-renders from here too.
      await this.deployments.update(deployment.id, {
        storagePrefix,
        dataRevision: project.dataRevision,
        contentPrefix: null,
        renderedHost: host,
        renderedSearch: project.searchSettings,
      });

      await this.goLive({ id: deployment.id }, project, host);
      await this.afterMemberPublish(project, deployment);
      await this.queueIndexNow(project, host, changedPagePaths(previous, timings));
      // ORNGBOT-APP-PLAN BA7.4: a connected OrngBot learns the pages that just went live.
      await this.orngbot.afterPublish(project.id).catch(() => undefined);
      // MULTI-PROJECT M1.5: the "Your sites" grid shows what just went live.
      await this.publishQueue
        .add(
          PROJECT_THUMBNAIL_JOB,
          { projectId: project.id },
          { jobId: `thumbnail-${project.id}`, removeOnComplete: true, removeOnFail: true },
        )
        .catch(() => undefined);
      publishSeconds.observe({ phase: 'render' }, timings.renderMs / 1000);
      publishSeconds.observe({ phase: 'upload' }, timings.uploadMs / 1000);
      publishSeconds.observe({ phase: 'total' }, (Date.now() - startedAt) / 1000);
      publishOutcomes.inc({ outcome: 'live' });
      this.logger.log(
        `publish.metrics deploymentId=${deployment.id} queueWaitMs=${startedAt - deployment.createdAt.getTime()} renderMs=${timings.renderMs} uploadMs=${timings.uploadMs} totalMs=${Date.now() - startedAt}`,
      );
    } catch (error) {
      publishOutcomes.inc({ outcome: 'failed' });
      const message = error instanceof Error ? error.message : 'Something went wrong publishing.';
      await this.deployments.update(deployment.id, { status: 'FAILED', error: message });
      await this.events.publishProject(project, {
        type: 'deployment.updated',
        projectId: project.id,
        deploymentId: deployment.id,
        status: 'FAILED',
      });
      await this.notifications.create(project.userId, project.id, 'PUBLISH_FAILED', {
        deploymentId: deployment.id,
        message,
      });
      throw error;
    } finally {
      await release();
    }
  }

  /**
   * TEAMS-PLAN TM7 (§9 S9): someone the project is shared with published. The owner's timeline gets a card with
   * Undo, and the hosted product emails the owner (once a day at most). Never fails the publish.
   */
  private async afterMemberPublish(
    project: ProjectEntity,
    deployment: Pick<DeploymentEntity, 'id' | 'actorUserId'>,
  ): Promise<void> {
    const actorUserId = deployment.actorUserId;
    if (!actorUserId || actorUserId === project.userId) return;
    await this.log?.memberChange(project, actorUserId, 'publish', 'Published the site', {
      deploymentId: deployment.id,
    });
    await this.teamEvents?.memberPublished(project, actorUserId).catch((error: unknown) => {
      this.logger.warn(
        `deploy.member_publish_notice_failed projectId=${project.id} ${String(error)}`,
      );
    });
  }

  /**
   * TEAMS-PLAN TM7 (TM0.11): the owner's Undo on a member's publish puts back the version that was live before it.
   * Only while the member's version is still the live one: a later publish, an unpublish or another Undo since
   * leaves nothing to undo. The pages come back as they were, then re-render if the records, the address or the
   * search settings moved on meanwhile. The owner's draft keeps the member's changes (the timeline's own Undo
   * handles those).
   */
  async undoMemberPublish(project: ProjectEntity, deploymentId: string): Promise<void> {
    if (!UUID.test(deploymentId)) throw new NotFoundException();
    const memberDeployment = await this.deployments.findOne({
      where: { id: deploymentId, projectId: project.id },
    });
    if (
      !memberDeployment?.actorUserId ||
      memberDeployment.actorUserId === project.userId ||
      !memberDeployment.liveAt
    ) {
      throw new NotFoundException();
    }
    const release = await this.lock.acquire(project.id);
    if (!release) {
      throw new ConflictException({
        code: 'PUBLISH_RUNNING',
        message: 'A publish is running. Try again in a moment.',
      });
    }
    try {
      const current = await this.projects.findOneOrFail({ where: { id: project.id } });
      if (current.status !== 'PUBLISHED' || current.activeDeploymentId !== memberDeployment.id) {
        throw new ConflictException({
          code: 'NOT_LIVE',
          message: 'This version isn’t live anymore, so there’s nothing to undo.',
        });
      }
      const previous = await this.deployments.findOne({
        where: {
          projectId: project.id,
          id: Not(memberDeployment.id),
          status: 'SUPERSEDED',
          restorable: true,
          storagePrefix: Not(IsNull()),
          liveAt: LessThan(memberDeployment.liveAt),
        },
        order: { liveAt: 'DESC' },
      });
      if (!previous) {
        throw new ConflictException({
          code: 'NO_PREVIOUS',
          message:
            'There’s no earlier version to put back. You can unpublish the site in Settings instead.',
        });
      }
      const host = this.hostFor(current);
      await this.goLive({ id: previous.id }, current, host);
      // Pages only the member's version had leave the CDN too (goLive purges the restored version's pages).
      const memberPaths = await this.pagePaths(memberDeployment.id);
      await this.cdnPurger.purge([host], memberPaths).catch(() =>
        this.publishQueue.add(
          'cdn-purge',
          { hosts: [host], paths: memberPaths },
          {
            attempts: 6,
            backoff: { type: 'exponential', delay: 30_000 },
            removeOnComplete: true,
          },
        ),
      );
      await queueSiteRerender(this.publishQueue, project.id);
      await this.log
        ?.append(current, {
          author: 'SYSTEM',
          kind: 'MESSAGE',
          text: 'Undid the publish: the version that was live before is back.',
          data: { publishUndone: memberDeployment.id, deploymentId: previous.id },
        })
        .catch((error: unknown) => {
          this.logger.warn(`deploy.undo_note_failed projectId=${project.id} ${String(error)}`);
        });
    } finally {
      await release();
    }
  }

  /** Atomic go-live transaction (B10.2.3-4), used by successful publish jobs. */
  private async goLive(
    deployment: Pick<DeploymentEntity, 'id'>,
    project: ProjectEntity,
    host: string,
  ): Promise<void> {
    await withTx(this.dataSource, async (manager) => {
      const locked = await lockProject(manager, project.id);

      if (locked.activeDeploymentId && locked.activeDeploymentId !== deployment.id) {
        await manager
          .getRepository(DeploymentEntity)
          .update(locked.activeDeploymentId, { status: 'SUPERSEDED' });
      }
      const now = new Date();
      await manager
        .getRepository(DeploymentEntity)
        .update(deployment.id, { status: 'LIVE', liveAt: now });
      await manager.getRepository(ProjectEntity).update(project.id, {
        activeDeploymentId: deployment.id,
        status: 'PUBLISHED',
        publishedAt: locked.publishedAt ?? now,
      });
      // ANALYTICS-SEO-PLAN AS3.1, AS4.1: the first publish turns on Analytics and SEO & AI search (the owner can see
      // them from the start). Later publishes leave the list alone.
      if (!locked.publishedAt) {
        await manager.query(
          `UPDATE projects SET capabilities = ARRAY(SELECT DISTINCT unnest(capabilities || ARRAY['analytics', 'seo']::text[])) WHERE id = $1`,
          [project.id],
        );
      }
    });

    await this.redis.publish(SITE_CACHE_INVALIDATE_CHANNEL, JSON.stringify({ hosts: [host] }));
    await this.events.publishProject(project, {
      type: 'deployment.updated',
      projectId: project.id,
      deploymentId: deployment.id,
      status: 'LIVE',
      url: siteOrigin(host, this.config.get('core')),
    });
    // The icon files too: their addresses stay the same from one version to the next.
    const paths = [...(await this.pagePaths(deployment.id)), ...SITE_ICON_PATHS];
    try {
      await this.cdnPurger.purge([host], paths);
    } catch {
      // B10.4.2: logged inside the purger; retried as its own job with backoff. A short `s-maxage` bounds
      // staleness meanwhile.
      await this.publishQueue.add(
        'cdn-purge',
        { hosts: [host], paths },
        { attempts: 6, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: true },
      );
    }
    // EXTERNAL-BACKEND-PLAN EB6.4: visitors may sign in at the address it's live on now.
    await this.supabaseSignIn.followAddressesSafely(project.id);
  }

  /** DY2.4: the data-refresh job's entry point; the same re-render as an address change. */
  async runDataRefresh(projectId: string): Promise<'done' | 'busy' | 'again'> {
    return this.rerenderLive(projectId);
  }

  /**
   * Re-renders the live deployment's code into `…/<deployment>/r<revision>-<host>/` when what its pages show is out
   * of date, switches the deployment's `contentPrefix`, drops the hosts' caches and purges the pages that changed.
   * Publish history doesn't change: this isn't a publish. Two reasons:
   * - DYNAMIC-SITES-PLAN DY2.4 (§5.4): the site's records changed (`dataRevision`).
   * - ANALYTICS-SEO-PLAN AS1.1: the site's address changed (a domain connected or removed, a new slug), so the
   *   canonical, `og:url`, sitemap and robots.txt name the current host. Also how sites published before AS1.1 get
   *   fixed: they have no `renderedHost`.
   * Returns `again` when records or the address changed while it ran, `busy` when a publish holds the site's lock.
   */
  async rerenderLive(
    projectId: string,
    options: { force?: boolean } = {},
  ): Promise<'done' | 'busy' | 'again'> {
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project || project.status !== 'PUBLISHED' || !project.activeDeploymentId) {
      return 'done';
    }
    const deployment = await this.deployments.findOne({
      where: { id: project.activeDeploymentId },
    });
    // Section-era deployments have no code to render again; they keep their files.
    if (!deployment?.snapshot.code || !deployment.storagePrefix) {
      return 'done';
    }
    const host = this.hostFor(project);
    const revision = project.dataRevision;
    const dataBehind =
      Boolean(deployment.appDefinition?.schema) && deployment.dataRevision < revision;
    const hostChanged = deployment.renderedHost !== host;
    if (hostChanged) await this.supabaseSignIn.followAddressesSafely(project.id);
    // AS1.9-AS1.11: the owner's search settings apply to the live site as soon as they're saved.
    const search = project.searchSettings ?? {};
    const searchChanged =
      JSON.stringify(deployment.renderedSearch ?? {}) !== JSON.stringify(search);
    if (!dataBehind && !hostChanged && !searchChanged && !options.force) {
      return 'done';
    }
    const release = await this.lock.acquire(project.id, 120_000);
    if (!release) {
      return 'busy';
    }
    try {
      const previousPrefix = deployment.contentPrefix ?? deployment.storagePrefix;
      const previous = await readManifest(
        this.storage,
        project.id,
        deployment.id,
        previousPrefix,
      ).catch(() => null);
      // A forced re-render (redirects changed) gets a folder of its own, so caches never mix the two.
      const prefix = `${deployment.storagePrefix}r${revision}-${renderTag(host, search)}${options.force ? `-${Date.now().toString(36)}` : ''}/`;
      if (prefix === deployment.contentPrefix) {
        return 'done';
      }
      const { app, demo } = await this.renderData(project.id, deployment);
      // AS1.7.3: a product whose link changed keeps its old link working.
      await this.redirects.onRecordPages(project.id, previous?.recordIds, recordIdsOf(app));
      const manifest = await renderAndUploadDeployment(
        this.storage,
        {
          projectId: project.id,
          deploymentId: deployment.id,
          contentVersion: deployment.contentVersion,
          snapshot: deployment.snapshot,
          siteUrl: siteOrigin(host, this.config.get('core')),
          // CLONE-IMPORT-PLAN LF4.3: the owner's own address when they set one.
          formEndpoint: project.formEndpointUrl ?? '/_forms/contact',
          turnstileSiteKey: this.config.get('spam').TURNSTILE_SITE_KEY,
          app,
          redirects: await this.redirects.forRender(project.id),
          seo: this.seoInput(project, deployment.snapshot, previous),
          assistant: await this.orngbot.forRender(project),
          reportLink: await this.safety.reportLink(project, host),
          demo,
          country: project.intakeAnswers.country,
        },
        this.siteBuilder,
        prefix,
      );
      const [, switched] = (await this.dataSource.query(
        `UPDATE deployments
            SET "dataRevision" = GREATEST("dataRevision", $2), "contentPrefix" = $3, "renderedHost" = $4,
                "renderedSearch" = $5::jsonb
          WHERE id = $1 AND ($6 OR "dataRevision" < $2 OR "renderedHost" IS DISTINCT FROM $4
                OR COALESCE("renderedSearch", '{}'::jsonb) IS DISTINCT FROM $5::jsonb)`,
        [deployment.id, revision, prefix, host, JSON.stringify(search), options.force === true],
      )) as [unknown, number];
      if (switched === 0) {
        await this.storage.deletePrefix('sites', prefix);
        return 'done';
      }
      // The old address's pages leave the caches too (it now redirects, or is gone).
      const oldHost =
        deployment.renderedHost ?? `${project.slug}.${this.config.get('core').ROOT_DOMAIN}`;
      const hosts = [...new Set([host, oldHost])];
      await this.redis.publish(SITE_CACHE_INVALIDATE_CHANNEL, JSON.stringify({ hosts }));
      const pages = changedPagePaths(previous, manifest);
      await this.queueIndexNow(project, host, pages);
      const paths = [...pages, ...changedIconPaths(previous, manifest)];
      if (paths.length > 0) {
        try {
          await this.cdnPurger.purge(hosts, paths);
        } catch {
          await this.publishQueue.add(
            'cdn-purge',
            { hosts, paths },
            {
              attempts: 6,
              backoff: { type: 'exponential', delay: 30_000 },
              removeOnComplete: true,
            },
          );
        }
      }
      if (hostChanged) {
        this.logger.log(
          `site_rerender.address project=${project.id} from=${deployment.renderedHost ?? 'unknown'} to=${host}`,
        );
      }
      // The previous re-render's files; the deployment's original render stays available.
      if (deployment.contentPrefix && deployment.contentPrefix !== prefix) {
        await this.storage.deletePrefix('sites', deployment.contentPrefix).catch(() => undefined);
      }
    } finally {
      await release();
    }
    const latest = await this.projects.findOne({
      where: { id: projectId },
      select: {
        id: true,
        dataRevision: true,
        slug: true,
        customDomain: true,
        searchSettings: true,
      },
    });
    if (!latest) {
      return 'done';
    }
    return latest.dataRevision > revision ||
      this.hostFor(latest) !== host ||
      JSON.stringify(latest.searchSettings ?? {}) !== JSON.stringify(search)
      ? 'again'
      : 'done';
  }

  /** AS1.1.4: live sites whose pages name another address than their current one (an event that was missed, or a
   * site published before AS1.1). The nightly sweep queues a re-render for each. */
  async staleAddressProjectIds(limit = 1_000): Promise<string[]> {
    const rows = (await this.dataSource.query(
      `SELECT p.id FROM projects p JOIN deployments d ON d.id = p."activeDeploymentId"
        WHERE p.status = 'PUBLISHED' AND p."deletedAt" IS NULL AND d."storagePrefix" IS NOT NULL
          AND d.snapshot ? 'code'
          AND (d."renderedHost" IS DISTINCT FROM COALESCE(p."customDomain", p.slug || '.' || $1)
               OR COALESCE(d."renderedSearch", '{}'::jsonb) IS DISTINCT FROM p."searchSettings")
        ORDER BY p."publishedAt" DESC NULLS LAST
        LIMIT $2`,
      [this.config.get('core').ROOT_DOMAIN, limit],
    )) as { id: string }[];
    return rows.map((row) => row.id);
  }

  /** What's live now (record pages for AS1.7.3, page stamps for AS1.4); null for a first publish. */
  private async liveManifest(
    activeDeploymentId: string | null,
  ): Promise<DeploymentManifest | null> {
    if (!activeDeploymentId) {
      return null;
    }
    const live = await this.deployments.findOne({ where: { id: activeDeploymentId } });
    if (!live?.storagePrefix) {
      return null;
    }
    return readManifest(
      this.storage,
      live.projectId,
      live.id,
      live.contentPrefix ?? live.storagePrefix,
    ).catch(() => null);
  }

  /** ANALYTICS-SEO-PLAN AS1: search settings, structured-data facts, icons and the last render's page stamps. */
  private seoInput(
    project: ProjectEntity,
    snapshot: DeploymentEntity['snapshot'],
    previous: DeploymentManifest | null,
  ): SiteSeoInput {
    return liveSeoInput({
      project,
      snapshot,
      assetsBaseUrl: this.config.get('storage').ASSETS_PUBLIC_BASE_URL,
      previousStamps: previous?.stamps,
    });
  }

  /** AS1.8: changed pages go to IndexNow, unless it's off (no key), the site is hidden or the host isn't public. */
  private async queueIndexNow(
    project: ProjectEntity,
    host: string,
    paths: string[],
  ): Promise<void> {
    if (
      !this.config.get('cdn').INDEXNOW_KEY ||
      paths.length === 0 ||
      searchSettingsOf(project.searchSettings).hidden ||
      !submittableHost(host)
    ) {
      return;
    }
    await this.publishQueue
      .add(
        INDEXNOW_JOB,
        { host, paths },
        {
          attempts: 2,
          backoff: { type: 'fixed', delay: 60_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      )
      .catch(() => undefined);
  }

  /** The `cdn-purge` retry job (B10.4.2); throwing lets BullMQ back off and try again. */
  async runPurgeJob(hosts: string[], paths: string[]): Promise<void> {
    await this.cdnPurger.purge(hosts, paths);
  }

  /** Every page of the deployed site (from its `site.json`), so a multi-page site is purged whole. */
  private async pagePaths(deploymentId: string): Promise<string[]> {
    const row = await this.deployments.findOne({
      where: { id: deploymentId },
      select: { id: true, snapshot: true },
    });
    return deploymentPagePaths(row?.snapshot);
  }

  /** `POST /projects/:projectId/unpublish` (B10.5.3): the next publish restores `PUBLISHED`. */
  async unpublish(project: ProjectEntity): Promise<ProjectEntity> {
    await this.projects.update(project.id, { status: 'UNPUBLISHED' });
    await this.redis.publish(
      SITE_CACHE_INVALIDATE_CHANNEL,
      JSON.stringify({ hosts: [this.hostFor(project)] }),
    );
    return this.projects.findOneOrFail({ where: { id: project.id } });
  }

  /** `pnpm ops:takedown` (B15.4.6): operator-initiated unpublish that, unlike the owner's own `unpublish`,
   * blocks any future republish attempt (enforced in `create` above) until cleared by hand. */
  async takedown(project: ProjectEntity, reason: string): Promise<void> {
    await this.projects.update(project.id, {
      status: 'UNPUBLISHED',
      unpublishReason: 'TAKEDOWN',
      takedownReason: reason || null,
    });
    await this.redis.publish(
      SITE_CACHE_INVALIDATE_CHANNEL,
      JSON.stringify({ hosts: [this.hostFor(project)] }),
    );
  }

  /** `GET /projects/:projectId/page`'s `liveContentVersion` (B10.5.4), also reused by `unpublish`'s response. */
  async liveContentVersionFor(
    project: Pick<ProjectEntity, 'activeDeploymentId'>,
  ): Promise<number | null> {
    if (!project.activeDeploymentId) {
      return null;
    }
    const live = await this.deployments.findOne({ where: { id: project.activeDeploymentId } });
    return live?.contentVersion ?? null;
  }

  /** Nightly retention sweep (B10.2.6): keeps the latest 10 distinct rendered prefixes per project, deletes
   * the rest from storage, and marks every deployment row that pointed at a deleted prefix `restorable=false`.
   * Legacy deployments can share a prefix, so this groups by prefix rather than by row. */
  async runRetentionSweep(): Promise<void> {
    const projects = await this.projects.find({ select: { id: true, activeDeploymentId: true } });
    for (const project of projects) {
      // Sequential per project: this is a low-frequency nightly job, not a hot path.
      // eslint-disable-next-line no-await-in-loop
      await this.sweepProject(project.id, project.activeDeploymentId);
    }
  }

  private async sweepProject(projectId: string, activeDeploymentId: string | null): Promise<void> {
    const rows = await this.deployments.find({
      where: { projectId, restorable: true },
      order: { createdAt: 'DESC' },
    });
    const lastSeenAt = new Map<string, number>();
    for (const row of rows) {
      if (!row.storagePrefix) {
        continue;
      }
      const seen = lastSeenAt.get(row.storagePrefix);
      if (seen === undefined || row.createdAt.getTime() > seen) {
        lastSeenAt.set(row.storagePrefix, row.createdAt.getTime());
      }
    }
    const keepPrefixes = new Set(
      [...lastSeenAt.entries()]
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([prefix]) => prefix),
    );

    const activePrefix = activeDeploymentId
      ? (rows.find((row) => row.id === activeDeploymentId)?.storagePrefix ?? null)
      : null;
    if (activePrefix) {
      keepPrefixes.add(activePrefix);
    }

    const prefixesToDelete = new Set(
      rows
        .map((row) => row.storagePrefix)
        .filter((prefix): prefix is string => prefix !== null && !keepPrefixes.has(prefix)),
    );
    for (const prefix of prefixesToDelete) {
      // eslint-disable-next-line no-await-in-loop
      await this.storage.deletePrefix('sites', prefix);
    }
    if (prefixesToDelete.size > 0) {
      await this.deployments.update(
        { projectId, storagePrefix: In([...prefixesToDelete]) },
        { restorable: false },
      );
    }
  }
}

/** A short, stable tag of what a re-render names (host, search settings) for its folder name. */
function renderTag(host: string, search: unknown): string {
  return createHash('sha1')
    .update(`${host}\n${JSON.stringify(search)}`)
    .digest('hex')
    .slice(0, 8);
}

/** DY2.4: page paths whose file changed between two renders (all of them when the old one has no hashes). */
/** The icon files a re-render changed (a new tab icon), for the CDN purge. */
export function changedIconPaths(
  previous: DeploymentManifest | null,
  next: DeploymentManifest,
): string[] {
  const before = new Map((previous?.files ?? []).map((file) => [file.path, file.hash]));
  return SITE_ICON_PATHS.filter((path) => {
    const file = next.files.find((candidate) => `/${candidate.path}` === path);
    return file ? !file.hash || before.get(file.path) !== file.hash : before.has(path.slice(1));
  });
}

export function changedPagePaths(
  previous: DeploymentManifest | null,
  next: DeploymentManifest,
): string[] {
  const before = new Map((previous?.files ?? []).map((file) => [file.path, file.hash]));
  const after = new Set(next.files.map((file) => file.path));
  const changed = next.files
    .filter((file) => !file.hash || before.get(file.path) !== file.hash)
    .map((file) => file.path);
  // A page that's gone (a removed product) must leave the CDN too.
  const removed = [...before.keys()].filter((path) => !after.has(path));
  return [...changed, ...removed]
    .filter((path) => path.endsWith('index.html'))
    .map((path) => (path === 'index.html' ? '/' : `/${path.slice(0, -'/index.html'.length)}`));
}
