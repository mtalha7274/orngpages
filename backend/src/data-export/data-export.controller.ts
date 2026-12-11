import type { DataExportFormat, DataExportListDto } from '@repo/shared';
import { COLLECTION_NAME_RE } from '@repo/shared/app';
import { Controller, Get, NotFoundException, Param, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AdminAuditService } from '../admin/admin-audit.service';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectEntity } from '../database/entities';
import { objectsToCsv, USER_COLUMNS, usersCsv } from './data-export.format';
import { DataExportService } from './data-export.service';

function format(value: string): DataExportFormat {
  if (value === 'csv' || value === 'json') return value;
  throw new NotFoundException();
}

/** CODE-EXPORT-PLAN CE6.1: Project → Settings → Download your data. Owner only (404 for anyone else's project). */
@UseGuards(ProjectAccessGuard)
@NeedsRight('customers')
@Controller('projects/:projectId/data-export')
export class DataExportController {
  constructor(
    private readonly data: DataExportService,
    private readonly audit: AdminAuditService,
  ) {}

  @Get()
  list(@CurrentProject() project: ProjectEntity): Promise<DataExportListDto> {
    return this.data.list(project);
  }

  @Get('collection/:name/:format')
  async collection(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('name') name: string,
    @Param('format') formatParam: string,
    @Res() res: Response,
  ): Promise<void> {
    const as = format(formatParam);
    if (!COLLECTION_NAME_RE.test(name)) throw new NotFoundException();
    const { fields, records } = await this.data.collection(project.id, name);
    await this.audited(user, project, `collection:${name}`, as, records.length);
    this.send(res, as, name, as === 'csv' ? objectsToCsv(records, fields) : records);
  }

  @Get(':kind/:format')
  async download(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('kind') kind: string,
    @Param('format') formatParam: string,
    @Res() res: Response,
  ): Promise<void> {
    const as = format(formatParam);
    if (kind === 'leads') {
      const leads = await this.data.leads(project.id);
      await this.audited(user, project, kind, as, leads.length);
      this.send(res, as, kind, as === 'csv' ? objectsToCsv(leads, []) : leads);
      return;
    }
    if (kind === 'orders' && as === 'csv') {
      const csv = await this.data.ordersCsv(project);
      await this.audited(user, project, kind, as, null);
      this.send(res, as, kind, `﻿${csv}`);
      return;
    }
    if (kind === 'users') {
      const users = await this.data.users(project.id);
      await this.audited(user, project, kind, as, users.length);
      this.send(
        res,
        as,
        kind,
        as === 'csv'
          ? usersCsv(users)
          : users.map((entry) => Object.fromEntries(USER_COLUMNS.map((key) => [key, entry[key]]))),
      );
      return;
    }
    throw new NotFoundException();
  }

  /** Our team, signed in as the owner, leaves an audit row for every download (like code reads, CE1.20). */
  private async audited(
    user: CurrentUserPayload,
    project: ProjectEntity,
    item: string,
    as: DataExportFormat,
    rows: number | null,
  ): Promise<void> {
    if (!user.impersonationId) return;
    await this.audit.record({
      action: 'data.export',
      targetType: 'project',
      targetId: project.id,
      after: { impersonationId: user.impersonationId, item, format: as, rows },
    });
  }

  private send(res: Response, as: DataExportFormat, name: string, body: unknown): void {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Type',
      as === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${as}"`);
    res.send(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  }
}
