import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ZodSerializerDto } from 'nestjs-zod';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { EntitlementGuard } from '../auth/entitlement.guard';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { toProjectResponse } from '../projects/project-mapper';
import { AppConfigService } from '../config/app-config.service';
import { DeploymentsService } from './deployments.service';
import { DeploymentDto, PublishReadinessDto, UnpublishResponseDto } from './dto';
import { PublishReadinessService } from './publish-readiness.service';

@Controller()
export class DeploymentsController {
  constructor(
    private readonly deployments: DeploymentsService,
    private readonly readiness: PublishReadinessService,
    private readonly config: AppConfigService,
  ) {}

  @UseGuards(ProjectAccessGuard)
  @Get('projects/:projectId/publish-readiness')
  @NeedsRight('view')
  @ZodSerializerDto(PublishReadinessDto)
  checkReadiness(@CurrentProject() project: ProjectEntity) {
    return this.readiness.check(project);
  }

  @UseGuards(ProjectAccessGuard, EntitlementGuard)
  @Post('projects/:projectId/deployments')
  @NeedsRight('publish')
  @ZodSerializerDto(DeploymentDto)
  create(@CurrentProject() project: ProjectEntity, @CurrentUser() user: CurrentUserPayload) {
    return this.deployments.create(project, 'OWNER', user.id);
  }

  @Get('deployments/:deploymentId')
  @ZodSerializerDto(DeploymentDto)
  get(@CurrentUser() user: CurrentUserPayload, @Param('deploymentId') deploymentId: string) {
    return this.deployments.getForOwner(deploymentId, user.id);
  }

  /** TEAMS-PLAN TM7: the owner's Undo on a member's publish (no `NeedsRight`: the owner's alone). */
  @UseGuards(ProjectAccessGuard)
  @Post('projects/:projectId/deployments/:deploymentId/undo-member-publish')
  @HttpCode(204)
  async undoMemberPublish(
    @CurrentProject() project: ProjectEntity,
    @Param('deploymentId') deploymentId: string,
  ): Promise<void> {
    await this.deployments.undoMemberPublish(project, deploymentId);
  }

  @UseGuards(ProjectAccessGuard)
  @Post('projects/:projectId/unpublish')
  @NeedsRight('publish')
  @HttpCode(200)
  @ZodSerializerDto(UnpublishResponseDto)
  async unpublish(@CurrentProject() project: ProjectEntity) {
    const updated = await this.deployments.unpublish(project);
    const liveContentVersion = await this.deployments.liveContentVersionFor(updated);
    return toProjectResponse(updated, liveContentVersion, this.config);
  }
}
