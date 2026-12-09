import type {
  AdminAuditRow,
  AdminPage,
  AdminQualityReport,
  AdminRun,
  AdminSystem,
  AdminUsageReport,
} from '@repo/shared/admin';
import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AdminQualityService } from './admin-quality.service';
import { sendList } from './admin-query';
import { AdminReportsService } from './admin-reports.service';
import { AdminRoute } from './admin-route.decorator';
import { AdminRunsService } from './admin-runs.service';
import { AdminAuditQueryDto, AdminRunsQueryDto, AdminUsageQueryDto } from './dto';

/** ADMIN-PLAN A2.1, A2.6, A2.7: read-only numbers. */
@AdminRoute()
@Controller('admin')
export class AdminReportsController {
  constructor(
    private readonly reports: AdminReportsService,
    private readonly runs: AdminRunsService,
    private readonly quality: AdminQualityService,
  ) {}

  @Get('usage')
  usage(@Query() query: AdminUsageQueryDto): Promise<AdminUsageReport> {
    return this.reports.usage(query);
  }

  /** CHAT-BUILDER-PLAN Y1.4: the chat builder's goal numbers and the runs worth a look. */
  @Get('quality')
  qualityReport(@Query() query: AdminUsageQueryDto): Promise<AdminQualityReport> {
    return this.quality.report(query);
  }

  @Get('runs')
  async listRuns(
    @Query() query: AdminRunsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminPage<AdminRun> | string> {
    return sendList(res, query, await this.runs.list(query), 'runs');
  }

  @Get('audit')
  async audit(
    @Query() query: AdminAuditQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminPage<AdminAuditRow> | string> {
    return sendList(res, query, await this.reports.audit(query), 'admin-audit');
  }

  @Get('system')
  system(): Promise<AdminSystem> {
    return this.reports.system();
  }
}
