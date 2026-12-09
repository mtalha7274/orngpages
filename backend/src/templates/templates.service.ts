import { BILLING_ERROR_CODES, MICROS_PER_CREDIT } from '@repo/shared/plans';
import {
  isManagedPath,
  type SiteTemplatePreview,
  type SiteTemplateSummary,
  TEMPLATE_META_FILE,
  type UseTemplateRequest,
} from '@repo/shared';
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { CurrentUserPayload } from '../auth/current-user.decorator';
import { SiteBuildService } from '../code/build/site-build.service';
import { CodeStoreService, type FileEdit } from '../code/code-store.service';
import { README_PATH } from '../code/scaffold';
import { PaymentRequiredException } from '../common/exceptions/payment-required.exception';
import { Credits } from '../edition/ports';
import { AgentRunEntity, ProjectEntity, SiteTemplateEntity } from '../database/entities';
import { ProjectsService } from '../projects/projects.service';
import { ProjectLifecycleService } from '../publishing/project-lifecycle.service';
import { personalizeTemplate } from './personalize';
import { toTemplateSummary } from './template-mapper';

/** A run in one of these may be building the site right now. */
const ACTIVE_RUN_STATUSES = ['QUEUED', 'RUNNING', 'AWAITING_APPROVAL'] as const;
const PREVIEW_CACHE_SIZE = 20;

/**
 * Site templates for owners: the gallery, previews, and starting a site from one. Using a template is an ordinary
 * TEMPLATE code version through `CodeStoreService.applyEdits` (build gate, Undo, live preview event), with the
 * price charged in the same transaction. No AI call is made.
 */
@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);
  private readonly previews = new Map<string, Promise<SiteTemplatePreview>>();

  constructor(
    @InjectRepository(SiteTemplateEntity)
    private readonly templates: Repository<SiteTemplateEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly code: CodeStoreService,
    private readonly builder: SiteBuildService,
    private readonly credits: Credits,
    private readonly projectsService: ProjectsService,
    private readonly lifecycle: ProjectLifecycleService,
  ) {}

  async list(): Promise<{ items: SiteTemplateSummary[] }> {
    const rows = await this.templates.find({
      where: { published: true },
      order: { sortOrder: 'ASC' },
      select: {
        id: true,
        slug: true,
        name: true,
        category: true,
        description: true,
        thumbnailUrl: true,
        priceMicros: true,
        pages: true,
      },
    });
    return { items: rows.map(toTemplateSummary) };
  }

  /** Every page as a standalone static document for a sandboxed iframe (no scripts, forms don't submit). Links stay
   * as the site has them; the gallery's preview dialog handles clicks on them. */
  async preview(slug: string): Promise<SiteTemplatePreview> {
    return this.previewOf(await this.published(slug));
  }

  /** Any template's preview, shown or hidden (the admin dashboard's). */
  previewOf(template: SiteTemplateEntity): Promise<SiteTemplatePreview> {
    const key = `${template.id}:${template.updatedAt.toISOString()}`;
    let preview = this.previews.get(key);
    if (!preview) {
      preview = this.renderPreview(template);
      this.previews.set(key, preview);
      preview.catch(() => this.previews.delete(key));
      if (this.previews.size > PREVIEW_CACHE_SIZE) {
        this.previews.delete(this.previews.keys().next().value!);
      }
    }
    return preview;
  }

  private async renderPreview(template: SiteTemplateEntity): Promise<SiteTemplatePreview> {
    const build = await this.builder.build(new Map(Object.entries(template.files)));
    if (!build.ok) {
      throw new InternalServerErrorException('This template could not be previewed.');
    }
    const lang = build.manifest?.locale ?? 'en';
    return {
      pages: template.pages.flatMap((page) => {
        const body = build.pages[page.path];
        if (body === undefined) {
          return [];
        }
        const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><link rel="stylesheet" href="${build.fontsUrl}"><style>${build.css}</style></head><body>${body}</body></html>`;
        return [{ ...page, html }];
      }),
    };
  }

  /**
   * Starts a site from a template: only before its first build, and not while the AI is working on it. The owner's
   * business name goes into `site.json`; everything else is the template's sample content, with sample facts and
   * reviews marked `data-placeholder` so the builder and publish checks point them out.
   */
  async use(user: CurrentUserPayload, project: ProjectEntity, request: UseTemplateRequest) {
    const template = await this.published(request.templateSlug);
    this.assertNotBuilt(project);
    const active = await this.runs.count({
      where: { projectId: project.id, status: In([...ACTIVE_RUN_STATUSES]) },
    });
    if (active > 0) {
      throw new ConflictException({
        code: 'BUILD_IN_PROGRESS',
        message: 'The AI is working on this site right now. Try again once it has finished.',
      });
    }

    const files = personalizeTemplate(
      new Map(Object.entries(template.files)),
      template,
      request.businessName,
    );
    const current = await this.code.readFiles(project.id);
    const edits: FileEdit[] = [
      ...[...current.keys()]
        .filter(
          (path) =>
            !files.has(path) &&
            !isManagedPath(path) &&
            path !== README_PATH &&
            path !== TEMPLATE_META_FILE,
        )
        .map((path) => ({ kind: 'delete' as const, path })),
      ...[...files].map(([path, content]) => ({ kind: 'write' as const, path, content })),
    ];

    const result = await this.code.applyEdits(project.id, user.id, edits, {
      source: 'TEMPLATE',
      userId: user.id,
      summary: `Started from the ${template.name} template`,
      beforePersist: async (manager, locked) => {
        this.assertNotBuilt(locked);
        const charge = await this.credits.chargeFixed(
          manager,
          user.id,
          template.priceMicros,
          `template ${template.slug} for project ${project.id}`,
          { free: Boolean(user.impersonationId) },
        );
        if (!charge.ok) {
          throw new PaymentRequiredException({
            code: BILLING_ERROR_CODES.INSUFFICIENT_CREDITS,
            message:
              charge.debtMicros === undefined
                ? `This template costs ${template.priceMicros / MICROS_PER_CREDIT} credits. Top up to use it.`
                : 'Your account has a balance owed from a refund. Top up to use templates again.',
          });
        }
        const now = new Date();
        await manager.update(ProjectEntity, project.id, {
          name: request.businessName,
          siteSettings: { ...locked.siteSettings, businessName: request.businessName },
          intakeCompletedAt: locked.intakeCompletedAt ?? now,
          firstBuildCompletedAt: now,
        });
        await manager.increment(SiteTemplateEntity, { id: template.id }, 'useCount', 1);
      },
    });
    if (!result.ok) {
      // Templates pass the build gate when uploaded (checkTemplatePackage), so this is a bug, not the owner's doing.
      this.logger.error(
        `templates.apply_failed slug=${template.slug} projectId=${project.id} ${result.code} ${result.message}`,
      );
      throw new InternalServerErrorException(
        'This template could not be applied. Nothing was charged; please try another one.',
      );
    }
    this.logger.log(
      `templates.used slug=${template.slug} projectId=${project.id} userId=${user.id}`,
    );
    await this.lifecycle.requestThumbnail(project.id).catch(() => undefined);
    const updated = await this.projects.findOneByOrFail({ id: project.id });
    return this.projectsService.get(updated);
  }

  private assertNotBuilt(project: ProjectEntity): void {
    if (project.firstBuildCompletedAt) {
      throw new ConflictException({
        code: 'SITE_ALREADY_BUILT',
        message: 'Templates are for new sites. Start a new site to use one.',
      });
    }
  }

  private async published(slug: string): Promise<SiteTemplateEntity> {
    const template = await this.templates.findOne({ where: { slug, published: true } });
    if (!template) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' });
    }
    return template;
  }
}
