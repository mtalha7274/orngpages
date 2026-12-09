import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import sharp from 'sharp';
import { Repository } from 'typeorm';
import { SiteBuildService } from '../code/build/site-build.service';
import { SiteScreenshotService } from '../code/build/site-screenshots';
import { SiteTemplateEntity } from '../database/entities';
import { StorageService } from '../storage/storage.service';

/** `publishing` queue job: a template's gallery thumbnail, taken by the worker (the only image with a browser). */
export const TEMPLATE_THUMBNAIL_JOB = 'template-thumbnail';

export const TEMPLATE_THUMBNAIL_PREFIX = 'assets/_templates';

/** The storage key of a design's thumbnail: one per version of the files, so a new upload gets a new image. */
export function templateThumbnailKey(slug: string, files: Record<string, string>): string {
  const hash = createHash('sha256');
  for (const [path, content] of Object.entries(files).toSorted(([a], [b]) => a.localeCompare(b))) {
    hash.update(path).update('\0').update(content).update('\0');
  }
  return `${TEMPLATE_THUMBNAIL_PREFIX}/${slug}/${hash.digest('hex').slice(0, 12)}.webp`;
}

/**
 * docs/TEMPLATES-PLAN.md: screenshots the top of a template's home page at 16:10 for the gallery and stores it. Runs
 * in the worker (`TEMPLATE_THUMBNAIL_JOB`), queued by every upload; a design that already has its thumbnail is
 * skipped. Kept apart from the rest of the templates module so the worker loads only this.
 */
@Injectable()
export class TemplateThumbnailsService {
  private readonly logger = new Logger(TemplateThumbnailsService.name);

  constructor(
    @InjectRepository(SiteTemplateEntity)
    private readonly templates: Repository<SiteTemplateEntity>,
    private readonly builder: SiteBuildService,
    private readonly screenshots: SiteScreenshotService,
    private readonly storage: StorageService,
  ) {}

  async capture(templateId: string): Promise<void> {
    const template = await this.templates.findOne({ where: { id: templateId } });
    if (!template) {
      return;
    }
    const key = templateThumbnailKey(template.slug, template.files);
    if (template.thumbnailUrl?.endsWith(key)) {
      return;
    }
    const build = await this.builder.build(new Map(Object.entries(template.files)));
    const shots = build.ok ? await this.screenshots.capture(build, '/', { mobile: false }) : null;
    if (!shots) {
      this.logger.warn(`templates.no_thumbnail slug=${template.slug}`);
      return;
    }
    const image = await sharp(shots.desktop)
      .resize({ width: 960, height: 600, fit: 'cover', position: 'top' })
      .webp({ quality: 80 })
      .toBuffer();
    await this.storage.putObject('assets', key, image, 'image/webp');
    await this.templates.update(template.id, { thumbnailUrl: this.storage.publicUrl(key) });
    this.logger.log(`templates.thumbnail slug=${template.slug}`);
  }
}
