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
import { OWNER_ONLY_CAPABILITIES } from '@repo/shared';
import { CurrentGrant, CurrentProject } from '../../auth/current-project.decorator';
import { assertRight, NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import type { ProjectGrant } from '../../edition/ports';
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
      available: await this.capabilities.available(project.userId, project),
    };
  }

  @Post()
  @NeedsRight('code')
  @HttpCode(200)
  async enable(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Body() body: unknown,
  ): Promise<{ enabled: CapabilityId[]; added: CapabilityId[] }> {
    const parsed = EnableBody.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Unknown capability');
    // TEAMS-PLAN §3: capabilities that take money or keys are the owner's to turn on.
    if (OWNER_ONLY_CAPABILITIES.includes(parsed.data.capability)) assertRight(grant, 'owner');
    // What the project may turn on is the owner's account's (its plan and features), whoever asks.
    return this.capabilities.enable(project.id, project.userId, [parsed.data.capability]);
  }
}
