import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ZodSerializerDto } from 'nestjs-zod';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { CurrentGrant, CurrentProject } from '../auth/current-project.decorator';
import type { ProjectGrant } from '../edition/ports';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import {
  CompleteIntakeResponseDto,
  CreateProjectRequestDto,
  IntakePatchDto,
  ProjectDto,
  ProjectListDto,
  SetSiteIconDto,
  SiteIconDto,
  SlugAvailabilityDto,
  UpdateProjectNameRequestDto,
  UpdateSlugRequestDto,
} from './dto';
import { ProjectsService } from './projects.service';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @ZodSerializerDto(ProjectDto)
  create(@CurrentUser() user: CurrentUserPayload, @Body() body: CreateProjectRequestDto) {
    return this.projects.create(user.id, body);
  }

  @Get()
  @ZodSerializerDto(ProjectListDto)
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.projects.list(user.id);
  }

  @Get('slug-availability')
  @ZodSerializerDto(SlugAvailabilityDto)
  checkGlobalSlugAvailability(@Query('slug') slug: string) {
    return this.projects.checkSlugAvailability(null, slug);
  }

  @UseGuards(ProjectAccessGuard)
  @Get(':projectId')
  @NeedsRight('view')
  @ZodSerializerDto(ProjectDto)
  get(@CurrentGrant() grant: ProjectGrant) {
    return this.projects.get(grant);
  }

  @UseGuards(ProjectAccessGuard)
  @Patch(':projectId')
  @ZodSerializerDto(ProjectDto)
  updateName(@CurrentProject() project: ProjectEntity, @Body() body: UpdateProjectNameRequestDto) {
    return this.projects.updateName(project, body.name);
  }

  /** The browser tab icon of the project's sites (live from the next publish). */
  @UseGuards(ProjectAccessGuard)
  @Get(':projectId/site-icon')
  @NeedsRight('view')
  @ZodSerializerDto(SiteIconDto)
  siteIcon(@CurrentProject() project: ProjectEntity) {
    return this.projects.siteIcon(project);
  }

  @UseGuards(ProjectAccessGuard)
  @Put(':projectId/site-icon')
  @NeedsRight('edit')
  @ZodSerializerDto(SiteIconDto)
  setSiteIcon(@CurrentProject() project: ProjectEntity, @Body() body: SetSiteIconDto) {
    return this.projects.setSiteIcon(project, body.assetId);
  }

  @UseGuards(ProjectAccessGuard)
  @Patch(':projectId/slug')
  @ZodSerializerDto(ProjectDto)
  updateSlug(@CurrentProject() project: ProjectEntity, @Body() body: UpdateSlugRequestDto) {
    return this.projects.updateSlug(project, body.slug);
  }

  @UseGuards(ProjectAccessGuard)
  @Get(':projectId/slug-availability')
  @ZodSerializerDto(SlugAvailabilityDto)
  checkSlugAvailability(@CurrentProject() project: ProjectEntity, @Query('slug') slug: string) {
    return this.projects.checkSlugAvailability(project, slug);
  }

  /** M1.2: a deleted site isn't visible to `ProjectAccessGuard`, so ownership is checked in the service. */
  @Post(':projectId/restore')
  @ZodSerializerDto(ProjectDto)
  restore(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string) {
    return this.projects.restore(user.id, projectId);
  }

  @UseGuards(ProjectAccessGuard)
  @Delete(':projectId')
  @HttpCode(204)
  delete(@CurrentProject() project: ProjectEntity) {
    return this.projects.delete(project);
  }

  @UseGuards(ProjectAccessGuard)
  @Patch(':projectId/intake')
  @ZodSerializerDto(ProjectDto)
  patchIntake(@CurrentProject() project: ProjectEntity, @Body() body: IntakePatchDto) {
    return this.projects.patchIntake(project, body);
  }

  @UseGuards(ProjectAccessGuard)
  @Post(':projectId/intake/complete')
  @ZodSerializerDto(CompleteIntakeResponseDto)
  completeIntake(@CurrentProject() project: ProjectEntity) {
    return this.projects.completeIntake(project);
  }
}
