import { GetPublishStatusInputSchema, type GetPublishStatusInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { DeploymentEntity } from '../../database/entities';
import { computeLiveUrl, siteOrigin } from '../../projects/live-url';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/** B10.6.1. */
@Injectable()
@AgentTool()
export class GetPublishStatusTool implements IAgentTool<GetPublishStatusInput> {
  readonly name = 'get_publish_status';
  readonly description =
    "Get whether the owner's site is currently published, its live URL(s), and how many changes are waiting to be published.";
  readonly input = GetPublishStatusInputSchema;
  readonly kind = 'read';

  constructor(
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    private readonly config: AppConfigService,
  ) {}

  label(): string {
    return 'Checking publish status…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    const project = ctx.project;
    const live = project.activeDeploymentId
      ? await this.deployments.findOne({ where: { id: project.activeDeploymentId } })
      : null;
    return {
      ok: true,
      status: project.status,
      liveUrl: computeLiveUrl(project, this.config.get('core')),
      customDomainUrl: project.customDomain
        ? siteOrigin(project.customDomain, this.config.get('core'))
        : null,
      unpublishedChangeCount: Math.max(project.contentVersion - (live?.contentVersion ?? 0), 0),
      lastPublishedAt: project.publishedAt?.toISOString() ?? null,
    };
  }
}
