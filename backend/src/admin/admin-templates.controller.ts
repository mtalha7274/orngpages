import {
  AdminDeleteTemplateRequestSchema,
  type AdminSiteTemplate,
  type AdminTemplatePackage,
  type SiteTemplatePreview,
  AdminUpdateTemplateRequestSchema,
  AdminUploadTemplateRequestSchema,
} from '@repo/shared';
import { creditsToMicros, MICROS_PER_CREDIT } from '@repo/shared/plans';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { createZodDto } from 'nestjs-zod';
import { Repository } from 'typeorm';
import { SiteTemplateEntity } from '../database/entities';
import { templateAuthoringPrompt } from '../templates/authoring-prompt';
import { TemplateLibraryService } from '../templates/template-library.service';
import { toTemplateSummary } from '../templates/template-mapper';
import { TemplatesService } from '../templates/templates.service';
import { AdminAuditService } from './admin-audit.service';
import { AdminRoute, ClientIp } from './admin-route.decorator';

class AdminUpdateTemplateRequestDto extends createZodDto(AdminUpdateTemplateRequestSchema) {}
class AdminUploadTemplateRequestDto extends createZodDto(AdminUploadTemplateRequestSchema) {}
class AdminDeleteTemplateRequestDto extends createZodDto(AdminDeleteTemplateRequestSchema) {}

/** Upload bodies carry a whole template (~20 KB typically, up to 2 MB): see main.ts for the larger JSON limit. */
export const ADMIN_TEMPLATES_PATH = 'admin/templates';

function toAdminTemplate(template: SiteTemplateEntity): AdminSiteTemplate {
  return {
    ...toTemplateSummary(template),
    id: template.id,
    published: template.published,
    sortOrder: template.sortOrder,
    useCount: template.useCount,
    updatedAt: template.updatedAt.toISOString(),
  };
}

/** docs/TEMPLATES-PLAN.md: the template library. Templates are uploaded here as packages (the dashboard unzips
 * them), checked like any site edit, and stored in the database; the price and visibility are set here too. */
@AdminRoute()
@Controller(ADMIN_TEMPLATES_PATH)
export class AdminTemplatesController {
  constructor(
    @InjectRepository(SiteTemplateEntity)
    private readonly templates: Repository<SiteTemplateEntity>,
    private readonly library: TemplateLibraryService,
    private readonly gallery: TemplatesService,
    private readonly audit: AdminAuditService,
  ) {}

  /** What an outside AI needs to build a template that uploads cleanly (the format only, not a design). */
  @Get('authoring-prompt')
  authoringPrompt(): { prompt: string } {
    return { prompt: templateAuthoringPrompt() };
  }

  /** A bulk upload sends a template per request (and again to replace them), past the default 120 a minute. */
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Post()
  async upload(
    @Body() body: AdminUploadTemplateRequestDto,
    @ClientIp() ip: string | null,
  ): Promise<AdminSiteTemplate> {
    const { template, created } = await this.library.import(body.files, {
      replace: body.replace,
      published: body.published,
    });
    await this.audit.record({
      action: created ? 'template.create' : 'template.replace',
      targetType: 'template',
      targetId: template.id,
      after: {
        slug: template.slug,
        name: template.name,
        files: Object.keys(template.files).length,
      },
      ip,
    });
    return toAdminTemplate(template);
  }

  /** Like the owners' preview, but for hidden templates too. */
  @Get(':id/preview')
  async preview(@Param('id', ParseUUIDPipe) id: string): Promise<SiteTemplatePreview> {
    return this.gallery.previewOf(await this.library.find(id));
  }

  @Get(':id/files')
  files(@Param('id', ParseUUIDPipe) id: string): Promise<AdminTemplatePackage> {
    return this.library.exportPackage(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminDeleteTemplateRequestDto,
    @ClientIp() ip: string | null,
  ): Promise<void> {
    const template = await this.library.remove(id);
    await this.audit.record({
      action: 'template.delete',
      targetType: 'template',
      targetId: id,
      reason: body.reason,
      before: { slug: template.slug, name: template.name, useCount: template.useCount },
      ip,
    });
  }

  @Get()
  async list(): Promise<{ items: AdminSiteTemplate[] }> {
    const rows = await this.templates.find({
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
        published: true,
        sortOrder: true,
        useCount: true,
        updatedAt: true,
      },
    });
    return { items: rows.map(toAdminTemplate) };
  }

  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminUpdateTemplateRequestDto,
    @ClientIp() ip: string | null,
  ): Promise<AdminSiteTemplate> {
    const template = await this.templates.findOne({ where: { id } });
    if (!template) {
      throw new NotFoundException();
    }
    const before = {
      priceCredits: template.priceMicros / MICROS_PER_CREDIT,
      published: template.published,
    };
    if (body.priceCredits !== undefined) {
      template.priceMicros = creditsToMicros(body.priceCredits);
    }
    if (body.published !== undefined) {
      template.published = body.published;
    }
    const saved = await this.templates.save(template);
    await this.audit.record({
      action: 'template.update',
      targetType: 'template',
      targetId: id,
      reason: body.reason,
      before,
      after: { priceCredits: saved.priceMicros / MICROS_PER_CREDIT, published: saved.published },
      ip,
    });
    return toAdminTemplate(saved);
  }
}
