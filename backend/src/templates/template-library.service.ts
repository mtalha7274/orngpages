import {
  type AdminTemplatePackage,
  type SiteTemplateMeta,
  TEMPLATE_DEFAULT_PRICE_CREDITS,
  TEMPLATE_META_FILE,
} from '@repo/shared';
import { creditsToMicros } from '@repo/shared/plans';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { SiteBuildService } from '../code/build/site-build.service';
import { SiteTemplateEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { StorageService } from '../storage/storage.service';
import { checkTemplatePackage } from './template-package';
import { TEMPLATE_THUMBNAIL_JOB, TEMPLATE_THUMBNAIL_PREFIX } from './template-thumbnails.service';

/**
 * docs/TEMPLATES-PLAN.md: the template library. Templates are uploaded as packages in the admin dashboard (or by
 * `ops:import-templates`) and live in the database, with a thumbnail in storage that the worker takes
 * (`TEMPLATE_THUMBNAIL_JOB`); none ship with the app. A package
 * must pass every check in `checkTemplatePackage` or nothing changes.
 */
@Injectable()
export class TemplateLibraryService {
  private readonly logger = new Logger(TemplateLibraryService.name);

  constructor(
    @InjectRepository(SiteTemplateEntity)
    private readonly templates: Repository<SiteTemplateEntity>,
    private readonly builder: SiteBuildService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
  ) {}

  /**
   * Adds a template, or with `replace` replaces the design of the one with the same slug (its price, visibility and
   * use count stay; sites already started from it keep their own copy). Throws 422 `TEMPLATE_INVALID` with every
   * problem in `details.issues`, or 409 `TEMPLATE_EXISTS`.
   */
  async import(
    raw: Record<string, string>,
    options: { replace: boolean; published: boolean },
  ): Promise<{ template: SiteTemplateEntity; created: boolean }> {
    const checked = await checkTemplatePackage(this.builder, raw);
    if (!checked.ok) {
      throw new UnprocessableEntityException({
        code: 'TEMPLATE_INVALID',
        message: `The template has ${checked.issues.length === 1 ? 'a problem' : `${checked.issues.length} problems`} to fix.`,
        details: { issues: checked.issues },
      });
    }
    const { meta, files } = checked.template;
    const existing = await this.templates.findOne({ where: { slug: meta.slug } });
    if (existing && !options.replace) {
      throw new ConflictException({
        code: 'TEMPLATE_EXISTS',
        message: `A template with the slug "${meta.slug}" (${existing.name}) already exists.`,
      });
    }
    const sortOrder = meta.sortOrder ?? existing?.sortOrder ?? (await this.nextSortOrder());
    const template = await this.templates.save(
      Object.assign(existing ?? this.templates.create(), {
        slug: meta.slug,
        name: meta.name,
        category: meta.category,
        description: meta.description,
        sampleBusinessName: meta.sampleBusinessName,
        sortOrder,
        files: Object.fromEntries(files),
        pages: (checked.build.manifest?.pages ?? []).map((page) => ({
          path: page.path,
          label: page.navLabel ?? page.title,
        })),
        priceMicros: existing?.priceMicros ?? creditsToMicros(TEMPLATE_DEFAULT_PRICE_CREDITS),
        published: existing?.published ?? options.published,
      }),
    );
    // The worker has the browser: it takes the gallery thumbnail and saves it on the row (the old one shows until then).
    await this.publishQueue.add(
      TEMPLATE_THUMBNAIL_JOB,
      { templateId: template.id },
      { jobId: `template-thumbnail-${template.id}`, removeOnComplete: true, removeOnFail: true },
    );
    this.logger.log(`templates.${existing ? 'replaced' : 'added'} slug=${meta.slug}`);
    return { template, created: !existing };
  }

  /** The package as it would be uploaded again: the site's files plus `template.json`. */
  async exportPackage(id: string): Promise<AdminTemplatePackage> {
    const template = await this.find(id);
    const meta: SiteTemplateMeta = {
      slug: template.slug,
      name: template.name,
      category: template.category,
      description: template.description,
      sampleBusinessName: template.sampleBusinessName,
      sortOrder: template.sortOrder,
    };
    return {
      slug: template.slug,
      files: { [TEMPLATE_META_FILE]: `${JSON.stringify(meta, null, 2)}\n`, ...template.files },
    };
  }

  /** Sites started from it keep their own copy of the files, so nothing else changes. */
  async remove(id: string): Promise<SiteTemplateEntity> {
    const template = await this.find(id);
    await this.templates.delete({ id });
    await this.storage
      .deletePrefix('assets', `${TEMPLATE_THUMBNAIL_PREFIX}/${template.slug}/`)
      .catch((error: unknown) =>
        this.logger.warn(
          `templates.thumbnail_delete_failed slug=${template.slug} ${String(error)}`,
        ),
      );
    return template;
  }

  async find(id: string): Promise<SiteTemplateEntity> {
    const template = await this.templates.findOne({ where: { id } });
    if (!template) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' });
    }
    return template;
  }

  private async nextSortOrder(): Promise<number> {
    const row = await this.templates
      .createQueryBuilder('t')
      .select('MAX(t.sortOrder)', 'max')
      .getRawOne<{ max: number | null }>();
    return (row?.max ?? 0) + 10;
  }
}
