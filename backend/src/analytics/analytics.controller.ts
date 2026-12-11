import { type AnalyticsResponse, AnalyticsQuerySchema } from '@repo/shared';
import { BadRequestException, Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { CurrentProject } from '../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { AnalyticsQueryService } from './analytics-query.service';
import { AnalyticsCollectorService } from './collector.service';

/** ANALYTICS-SEO-PLAN AS3.2: the owner's Analytics page. */
@UseGuards(ProjectAccessGuard)
@NeedsRight('view')
@Controller('projects/:projectId/analytics')
export class AnalyticsController {
  constructor(
    private readonly queries: AnalyticsQueryService,
    private readonly collector: AnalyticsCollectorService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(
    @CurrentProject() project: ProjectEntity,
    @Query() raw: Record<string, unknown>,
  ): Promise<AnalyticsResponse> {
    const query = AnalyticsQuerySchema.safeParse(raw);
    if (!query.success) {
      throw new BadRequestException({ code: 'INVALID_QUERY', message: 'Pick a range and a tab.' });
    }
    return this.queries.read(project.id, query.data);
  }

  /** AS2.7: people on the site in the last 5 minutes. */
  @Get('live')
  @Header('Cache-Control', 'no-store')
  async live(@CurrentProject() project: ProjectEntity): Promise<{ now: number }> {
    return { now: await this.collector.liveCount(project.id) };
  }
}
