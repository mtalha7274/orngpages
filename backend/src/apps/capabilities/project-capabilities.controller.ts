import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { CapabilityIdSchema, type CapabilityId } from '@repo/shared/app';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import type { ProjectEntity } from '../../database/entities';
import { ProjectCapabilitiesService } from './project-capabilities.service';

const EnableBody = z.object({ capability: CapabilityIdSchema });

/** CAPABILITIES-PLAN CB4: the project panel's ⌘K picker: what's on, what may be turned on, and turning one on. */
@Controller('projects/:projectId/capabilities')
@UseGuards(ProjectAccessGuard)
export class ProjectCapabilitiesController {
  constructor(private readonly capabilities: ProjectCapabilitiesService) {}

  @Get()
  @NeedsRight('view')
  async list(
    @CurrentProject() project: ProjectEntity,
  ): Promise<{ enabled: CapabilityId[]; available: CapabilityId[] }> {
    return {
      enabled: project.capabilities ?? [],
      available: await this.capabilities.available(project.userId),
    };
  }

  @Post()
  @NeedsRight('code')
  @HttpCode(200)
  async enable(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: unknown,
  ): Promise<{ enabled: CapabilityId[]; added: CapabilityId[] }> {
    const parsed = EnableBody.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Unknown capability');
    return this.capabilities.enable(project.id, user.id, [parsed.data.capability]);
  }
}
