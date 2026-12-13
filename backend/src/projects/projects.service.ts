import { ProjectAccess, type ProjectGrant, ProjectTeamEvents } from '../edition/ports';
import { DEFAULT_PROJECT_NAME } from './project-name';
import {
  IntakeAnswersSchema,
  IntakeDraftSchema,
  type CreateProjectRequest,
  type IntakeDraft,
  type SiteIcon,
} from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { EventBus } from '../events/event-bus.service';
import { BuilderChatPolicy } from '../platform/builder-chat.policy';
import { toRenderAsset } from '../assets/assets.service';
import { AssetEntity, DeploymentEntity, ProjectEntity } from '../database/entities';
import { ProjectLifecycleService } from '../publishing/project-lifecycle.service';
import { intakeToSiteSettings } from './intake-mapper';
import { firstSiteState } from './first-site';
import { toProjectResponse } from './project-mapper';
import { followName } from './slug-follow';
import { SlugService } from './slug.service';
import { SLUG_REDIRECT_TTL_SECONDS, slugRedirectKey } from './slug-redirect';
import { REDIS_CLIENT } from '../redis/redis.module';
import { SITE_CACHE_INVALIDATE_CHANNEL } from '../publishing/deployments.service';
import { queueSiteRerender } from '../publishing/project-jobs';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';
import type Redis from 'ioredis';
import { projectCap } from '../plans/owner-plan';

function deepMergeIntake(previous: IntakeDraft, patch: IntakeDraft): IntakeDraft {
  // Arrays replace rather than merge (B4.3.1); everything else is a shallow object merge one level deep.
  const merged: Record<string, unknown> = { ...previous };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    const previousValue = (previous as Record<string, unknown>)[key];
    merged[key] =
      !Array.isArray(value) &&
      typeof value === 'object' &&
      value !== null &&
      typeof previousValue === 'object' &&
      previousValue !== null
        ? { ...previousValue, ...value }
        : value;
  }
  return merged;
}

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    private readonly lifecycle: ProjectLifecycleService,
    private readonly slugs: SlugService,
    private readonly config: AppConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
    private readonly events: EventBus,
    private readonly chatPolicy: BuilderChatPolicy,
    private readonly access: ProjectAccess,
    private readonly teamEvents: ProjectTeamEvents,
  ) {}

  /** MCP-FIRST-PLAN MF5: "Your sites" in the owner's other tabs (and a connected AI's new project) shows at once. */
  private async listChanged(userId: string): Promise<void> {
    try {
      await this.events.publish(userId, { type: 'projects.changed' });
    } catch (error) {
      this.logger.warn(
        `projects.event_failed userId=${userId} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async create(userId: string, input: CreateProjectRequest) {
    // A project left empty (made before projects waited for their first message) is used again, not duplicated.
    if (!input.name?.trim() && !input.startIn) {
      const empty = await this.emptyProjects(userId).getOne();
      if (empty) {
        if (!(await this.chatPolicy.enabledForUserId(userId))) {
          empty.intakeCompletedAt = new Date();
          await this.projects.update(empty.id, { intakeCompletedAt: empty.intakeCompletedAt });
        }
        return this.toResponse(empty);
      }
    }
    // UP0.3: Free keeps the env's cap; a plan has a fair-use ceiling, never shown as a project count.
    const cap = await projectCap(this.projects.manager, this.config, userId);
    // M1.6: deleted sites (even ones still restorable) don't count; soft-deleted rows are left out of `count`.
    const count = await this.projects.count({ where: { userId } });
    if (cap !== null && count >= cap) {
      throw new ConflictException({
        code: 'PROJECT_LIMIT_REACHED',
        message: `You can have up to ${cap} projects at a time. Delete one you don’t need${cap === this.config.get('core').MAX_PROJECTS_PER_USER ? ', or choose a plan for more' : ''}.`,
      });
    }

    const name = input.name?.trim() || DEFAULT_PROJECT_NAME;
    const theme = THEME_PRESETS[0]!.theme;

    // MCP-FIRST-PLAN MF1.5: without the AI chat there's no first message to wait for; the builder opens at once. The
    // same for a project started in the Terminal (OS5): the owner's own AI builds it there.
    const ready = input.startIn === 'terminal' || !(await this.chatPolicy.enabledForUserId(userId));
    const project = await this.insertWithFreeSlug(userId, name, theme, ready);
    await this.listChanged(userId);
    return this.toResponse(project);
  }

  /** Two owners creating "Untitled project" at the same moment can both be offered the same free slug; the unique
   * index catches the loser, which simply picks again. */
  private async insertWithFreeSlug(
    userId: string,
    name: string,
    theme: ProjectEntity['theme'],
    ready: boolean,
  ): Promise<ProjectEntity> {
    for (let attempt = 0; ; attempt += 1) {
      const slug = await this.slugs.generateUnique(name || this.slugs.randomPlaceholder()); // eslint-disable-line no-await-in-loop
      try {
        // eslint-disable-next-line no-await-in-loop
        return await this.projects.save(
          this.projects.create({
            userId,
            name,
            slug,
            theme,
            siteSettings: { businessName: name, socials: {} },
            intakeAnswers: {},
            ...(ready ? { intakeCompletedAt: new Date() } : {}),
          }),
        );
      } catch (error) {
        if (attempt >= 4 || (error as { code?: string }).code !== '23505') {
          throw error;
        }
      }
    }
  }

  /**
   * PLAN-MODE-PLAN PM6: projects with nothing in them (no message, template or build). A new project is only created
   * once its first message is sent, so these are leftovers from before: hidden from the list, reused by `create`.
   */
  private emptyProjects(userId: string) {
    return this.projects
      .createQueryBuilder('project')
      .where('project.userId = :userId', { userId })
      .andWhere('project.intakeCompletedAt IS NULL')
      .andWhere('project.codeVersionId IS NULL')
      .andWhere(
        'NOT EXISTS (SELECT 1 FROM agent_messages message WHERE message."projectId" = project.id)',
      )
      .orderBy('project.createdAt', 'DESC');
  }

  /** M1.4: everything the "Your sites" grid needs in one call. */
  async list(userId: string) {
    const empty = new Set(
      (await this.emptyProjects(userId).select('project.id').getMany()).map(
        (project) => project.id,
      ),
    );
    const projects = (
      await this.projects.find({ where: { userId }, order: { updatedAt: 'DESC' } })
    ).filter((project) => !empty.has(project.id));
    // M1.5: a designed site without a current thumbnail gets one taken in the background (deduplicated per site).
    // A draft is never published, so its picture is renewed here once the site has changed since it was taken.
    await Promise.all(
      projects
        .filter((project) => project.codeVersionId && thumbnailStale(project))
        .map((project) => this.lifecycle.requestThumbnail(project.id).catch(() => undefined)),
    );
    // TEAMS-PLAN TM1: projects others share with this person ("Shared with you"; none on a single-owner install).
    const shared = await this.access.shared(userId);
    return {
      items: await Promise.all(projects.map((project) => this.toResponse(project))),
      shared: await Promise.all(
        shared.map(async (grant) => this.withAccess(grant, await this.toResponse(grant.project))),
      ),
      deleted: await this.lifecycle.listDeleted(userId),
      // OS1.4: left out when there's no limit (a single-owner install).
      maxProjects: (await projectCap(this.projects.manager, this.config, userId)) ?? undefined,
    };
  }

  /** M1.2 */
  async restore(userId: string, projectId: string) {
    const restored = await this.lifecycle.restore(userId, projectId);
    await this.listChanged(userId);
    return this.toResponse(restored);
  }

  /** TEAMS-PLAN TM1: a project someone else owns carries the person's rights (the dashboard hides the rest). */
  async get(grant: ProjectGrant) {
    return this.withAccess(grant, await this.toResponse(grant.project));
  }

  private withAccess<T extends object>(grant: ProjectGrant, response: T) {
    return grant.owner
      ? response
      : { ...response, access: { rights: [...grant.rights], ownerName: grant.ownerName } };
  }

  /** The browser tab icon the owner picked (an uploaded image), and what a live site shows without one. */
  async siteIcon(project: ProjectEntity): Promise<SiteIcon> {
    const ref = project.siteSettings.favicon;
    const asset =
      ref && 'assetId' in ref
        ? await this.projects.manager
            .getRepository(AssetEntity)
            .findOne({ where: { id: ref.assetId, projectId: project.id, status: 'READY' } })
        : null;
    return {
      icon: asset?.url ? { assetId: asset.id, url: asset.url } : null,
      usesLogo: Boolean(project.siteSettings.logo),
    };
  }

  /**
   * Sets or clears the browser tab icon: an image uploaded to this project and ready. A live site shows it at once
   * (2026-12-13): it isn't a change to publish, so it would otherwise wait for one the owner had no reason to make.
   */
  async setSiteIcon(project: ProjectEntity, assetId: string | null): Promise<SiteIcon> {
    let asset: AssetEntity | null = null;
    if (assetId) {
      asset = await this.projects.manager
        .getRepository(AssetEntity)
        .findOne({ where: { id: assetId, projectId: project.id } });
      if (!asset || asset.status !== 'READY' || !asset.url) {
        throw new BadRequestException({
          code: 'ICON_NOT_READY',
          message: "That image isn't ready yet. Try again in a moment.",
        });
      }
    }
    const saved = await this.projects.manager.transaction(async (manager) => {
      const locked = await manager
        .getRepository(ProjectEntity)
        .findOneOrFail({ where: { id: project.id }, lock: { mode: 'pessimistic_write' } });
      const { favicon: _previous, ...rest } = locked.siteSettings;
      locked.siteSettings = assetId ? { ...rest, favicon: { assetId } } : rest;
      return manager.save(locked);
    });
    await this.iconToLive(saved, asset);
    return this.siteIcon(saved);
  }

  /**
   * The live version takes the new icon (its settings are what a render reads), then the site renders again: new icon
   * files, and pages whose icon links carry the new version, so browsers and the CDN fetch it.
   */
  private async iconToLive(project: ProjectEntity, asset: AssetEntity | null): Promise<void> {
    if (project.status !== 'PUBLISHED' || !project.activeDeploymentId) return;
    const deployments = this.projects.manager.getRepository(DeploymentEntity);
    const live = await deployments.findOne({ where: { id: project.activeDeploymentId } });
    if (!live?.snapshot) return;
    const { favicon: _previous, ...rest } = live.snapshot.siteSettings;
    const rendered = asset ? toRenderAsset(asset) : null;
    await deployments.update(live.id, {
      snapshot: {
        ...live.snapshot,
        siteSettings: asset ? { ...rest, favicon: { assetId: asset.id } } : rest,
        assets: rendered
          ? { ...live.snapshot.assets, [rendered.id]: rendered }
          : live.snapshot.assets,
      },
    });
    await queueSiteRerender(this.publishQueue, project.id, { force: true });
  }

  async updateName(project: ProjectEntity, name: string) {
    await this.projects.update(project.id, { name });
    // OS5: a new project's placeholder address becomes its name's.
    await followName(this.projects, this.slugs, project.id);
    await this.listChanged(project.userId);
    return this.toResponse(await this.reload(project.id));
  }

  async updateSlug(project: ProjectEntity, slug: string) {
    if (!(await this.slugs.isAvailable(slug, project.id))) {
      throw new ConflictException({
        code: 'SLUG_TAKEN',
        message: 'That address is already taken.',
      });
    }
    const oldSlug = project.slug;
    await this.projects.update(project.id, { slug });
    if (oldSlug !== slug) {
      // B4.2.5: links to a published site's old address keep working (301) for 30 days.
      if (project.activeDeploymentId) {
        await this.redis.set(slugRedirectKey(oldSlug), project.id, 'EX', SLUG_REDIRECT_TTL_SECONDS);
      }
      await this.redis.del(slugRedirectKey(slug));
      const { ROOT_DOMAIN } = this.config.get('core');
      await this.redis.publish(
        SITE_CACHE_INVALIDATE_CHANNEL,
        JSON.stringify({ hosts: [`${oldSlug}.${ROOT_DOMAIN}`, `${slug}.${ROOT_DOMAIN}`] }),
      );
      // ANALYTICS-SEO-PLAN AS1.1: the live pages name the new address (a custom domain's pages don't change).
      if (project.activeDeploymentId && !project.customDomain) {
        await queueSiteRerender(this.publishQueue, project.id);
      }
    }
    return this.toResponse(await this.reload(project.id));
  }

  async checkSlugAvailability(project: ProjectEntity | null, slug: string) {
    return this.slugs.checkAvailability(slug, project?.id);
  }

  /** M1.1: offline at once, restorable for a week, then purged with its files (`ProjectLifecycleService`).
   * TODO Phase 2: duplicate a site, and transfer a site to another account. */
  async delete(project: ProjectEntity): Promise<void> {
    await this.lifecycle.softDelete(project);
    await this.listChanged(project.userId);
    // TEAMS-PLAN TM6 (§7): the people it's shared with lose it now and are told; its invites end.
    await this.teamEvents.deleted(project);
  }

  async patchIntake(project: ProjectEntity, patch: IntakeDraft) {
    const parsed = IntakeDraftSchema.parse(patch);
    const merged = deepMergeIntake(project.intakeAnswers, parsed);
    const update: Partial<ProjectEntity> = { intakeAnswers: merged };
    if (merged.businessName) {
      update.name = merged.businessName;
    }
    if (merged.businessType) {
      update.businessType =
        typeof merged.businessType === 'string' ? merged.businessType : merged.businessType.other;
    }
    await this.projects.update(project.id, update);
    if (update.name) await followName(this.projects, this.slugs, project.id);
    return this.toResponse(await this.reload(project.id));
  }

  /** `POST /projects/:id/intake/complete`: checks the intake answers and marks the intake done, with the business
   * details they give saved as site settings. No AI call and no draft designs (OPEN-ISSUES O30: the template
   * suggestions are gone); the site itself comes from the chat's first build, or the owner's own code. */
  async completeIntake(project: ProjectEntity): Promise<{ ok: true }> {
    if (project.intakeCompletedAt) {
      return { ok: true };
    }
    // MF1.5: a project started before the AI chat was switched off opens in the builder as it is.
    if (!(await this.chatPolicy.enabledForUserId(project.userId))) {
      await this.projects.update(project.id, { intakeCompletedAt: new Date() });
      return { ok: true };
    }
    const result = IntakeAnswersSchema.safeParse(project.intakeAnswers);
    if (!result.success) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of result.error.issues) {
        (fieldErrors[issue.path.join('.') || '_root'] ??= []).push(issue.message);
      }
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'A few things still need filling in before we can start your draft.',
        details: { fieldErrors },
      });
    }
    const siteSettings = intakeToSiteSettings(result.data, project.siteSettings);
    await this.projects.update(project.id, { siteSettings, intakeCompletedAt: new Date() });
    return { ok: true };
  }

  private async reload(projectId: string): Promise<ProjectEntity> {
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException();
    }
    return project;
  }

  private async toResponse(project: ProjectEntity) {
    const liveContentVersion = project.activeDeploymentId
      ? ((await this.deployments.findOne({ where: { id: project.activeDeploymentId } }))
          ?.contentVersion ?? null)
      : null;
    // J10: the site shows once a build saved; a first build that saved nothing keeps the canvas, with Continue.
    const first = await firstSiteState(this.projects.manager, project);
    return {
      ...toProjectResponse(project, liveContentVersion, this.config),
      firstSiteReady: first.ready,
      ...(first.stopped ? { firstBuildStopped: true } : {}),
    };
  }
}

/** M1.5: no thumbnail yet, or one of an older version than the site's current one (`…/thumbnail-<version>.webp`). */
export function thumbnailStale(project: {
  thumbnailUrl: string | null;
  contentVersion: number;
}): boolean {
  return !project.thumbnailUrl?.endsWith(`/thumbnail-${project.contentVersion}.webp`);
}
