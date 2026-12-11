import { ProjectLogService } from '../../project-log/project-log.service';
import type { McpProjectActivity } from '@repo/shared/mcp';
import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, type Repository } from 'typeorm';
import { CurrentProject } from '../../auth/current-project.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { CodeVersionEntity, type ProjectEntity } from '../../database/entities';
import { McpEnabledGuard } from '../mcp-enabled.guard';
import { McpLeaseService } from '../mcp-lease.service';

const RECENT_MS = 10 * 60_000;

/** MCP-SERVER-PLAN 4.7, 6.3: the builder's view of outside apps on one project, and Take over. Owner only. */
@UseGuards(McpEnabledGuard, ProjectAccessGuard)
@Controller('mcp-connections/projects/:projectId')
export class McpProjectActivityController {
  constructor(
    private readonly lease: McpLeaseService,
    private readonly log: ProjectLogService,
    @InjectRepository(CodeVersionEntity) private readonly versions: Repository<CodeVersionEntity>,
  ) {}

  @Get('activity')
  @NeedsRight('view')
  async activity(@CurrentProject() project: ProjectEntity): Promise<McpProjectActivity> {
    const [holder, last] = await Promise.all([
      this.lease.holder(project.id),
      this.versions.findOne({
        where: {
          projectId: project.id,
          source: 'EXTERNAL',
          createdAt: MoreThan(new Date(Date.now() - RECENT_MS)),
        },
        order: { createdAt: 'DESC' },
        select: { id: true, externalClient: true, createdAt: true, summary: true },
      }),
    ]);
    return {
      editing: holder
        ? { clientName: holder.clientName, until: new Date(holder.until).toISOString() }
        : null,
      lastChange: last
        ? {
            clientName: last.externalClient ?? 'An app',
            at: last.createdAt.toISOString(),
            summary: last.summary,
          }
        : null,
    };
  }

  /** The owner takes the project back: the app's lease ends and its next write is refused (MC0.3). */
  @Post('take-over')
  @NeedsRight('chat')
  @HttpCode(204)
  async takeOver(@CurrentProject() project: ProjectEntity): Promise<void> {
    const holder = await this.lease.takeOver(project.id, project.userId);
    // MF4 edge cases: the log says so, and the app's next get_handoff sees it.
    if (holder) {
      await this.log.append(project, {
        author: 'SYSTEM',
        kind: 'MESSAGE',
        text: `You took over from ${holder.clientName}. It can't change the site until you let it carry on.`,
      });
    }
  }
}
