import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { AppUsage } from '@repo/shared/app';
import { z } from 'zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import type { ProjectEntity } from '../../database/entities';
import { AppAllowanceService } from './app-allowance.service';

/** OFFER-PLAN OF4: the meters in Cloud (Database, Users, File storage): how much of its allowance a data env holds. */
@NeedsRight('view')
@Controller('projects/:projectId/app/usage')
@UseGuards(ProjectAccessGuard)
export class AppUsageController {
  constructor(private readonly allowances: AppAllowanceService) {}

  @Get() async usage(
    @CurrentProject() project: ProjectEntity,
    @Query('env') env?: string,
  ): Promise<AppUsage> {
    const parsed = z.enum(['live', 'preview']).safeParse(env ?? 'live');
    if (!parsed.success) throw new BadRequestException('env must be live or preview');
    return this.allowances.usage(project.id, parsed.data);
  }
}
