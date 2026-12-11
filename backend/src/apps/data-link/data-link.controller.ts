import { type DataHomeDto, type DataLinkResult, SetDataHomeSchema } from '@repo/shared/app';
import { Body, Controller, Delete, Get, Put, UseGuards } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { CurrentGrant, CurrentProject } from '../../auth/current-project.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import type { ProjectEntity } from '../../database/entities';
import type { ProjectGrant } from '../../edition/ports';
import { DataLinkService } from './data-link.service';

class SetDataHomeDto extends createZodDto(SetDataHomeSchema) {}

/**
 * SHARED-DATA-PLAN SD1.4: Settings, Data. Where the project's data lives; use another project's data, or stop. Our team
 * signed in as the owner can look but not link (it moves which data a site serves).
 */
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/data-home')
export class DataLinkController {
  constructor(private readonly links: DataLinkService) {}

  @Get()
  @NeedsRight('view')
  async state(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
  ): Promise<DataHomeDto> {
    const state = await this.links.state(project.userId, project.id);
    // TEAMS-PLAN TM8.3: only the owner links, so only the owner sees their other projects' names.
    return grant.rights.has('owner') ? state : { ...state, candidates: [] };
  }

  @Put()
  @NoImpersonation()
  link(
    @CurrentProject() project: ProjectEntity,
    @Body() body: SetDataHomeDto,
  ): Promise<DataLinkResult> {
    return this.links.link(project.userId, project.id, body.homeId);
  }

  @Delete()
  @NoImpersonation()
  unlink(@CurrentProject() project: ProjectEntity): Promise<DataHomeDto> {
    return this.links.unlink(project.userId, project.id);
  }
}
