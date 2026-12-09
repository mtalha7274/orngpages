import {
  SiteTemplateListSchema,
  SiteTemplatePreviewSchema,
  TemplateSlugSchema,
  UseTemplateRequestSchema,
} from '@repo/shared';
import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { ProjectOwnerGuard } from '../auth/project-owner.guard';
import { Public } from '../auth/public.decorator';
import type { ProjectEntity } from '../database/entities';
import { ProjectDto } from '../projects/dto';
import { TemplatesAccess } from './templates-access';
import { TemplatesService } from './templates.service';

class SiteTemplateListDto extends createZodDto(SiteTemplateListSchema) {}
class SiteTemplatePreviewDto extends createZodDto(SiteTemplatePreviewSchema) {}
class UseTemplateRequestDto extends createZodDto(UseTemplateRequestSchema) {}

/** The gallery is public (sample content only), so the landing page can show it too. MF2.2: hidden (404) while the AI
 * chat is off, except for a signed-in account that keeps it (`TemplatesAccess`). */
@UseGuards(TemplatesAccess)
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Public()
  @Get()
  @ZodSerializerDto(SiteTemplateListDto)
  list() {
    return this.templates.list();
  }

  @Public()
  @Get(':slug/preview')
  @ZodSerializerDto(SiteTemplatePreviewDto)
  preview(@Param('slug') slug: string) {
    return this.templates.preview(TemplateSlugSchema.parse(slug));
  }
}

@UseGuards(ProjectOwnerGuard, TemplatesAccess)
@Controller('projects/:projectId/template')
export class ProjectTemplateController {
  constructor(private readonly templates: TemplatesService) {}

  /** Starts the site from a template, for the template's price in credits. MF2.2: 404 while the AI chat is off. */
  @Post()
  @HttpCode(200)
  @ZodSerializerDto(ProjectDto)
  use(
    @CurrentUser() user: CurrentUserPayload,
    @CurrentProject() project: ProjectEntity,
    @Body() body: UseTemplateRequestDto,
  ) {
    return this.templates.use(user, project, body);
  }
}
