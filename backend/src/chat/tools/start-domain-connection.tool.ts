import type { ChatCard } from '@repo/shared/agent';
import {
  StartDomainConnectionInputSchema,
  type StartDomainConnectionInput,
} from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { DomainsService } from '../../domains/domains.service';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';
import { toDomainCard } from './domain-card';

/** B12.6.1: the same flow as `PUT /projects/:projectId/domain`. */
@Injectable()
@AgentTool()
export class StartDomainConnectionTool implements IAgentTool<StartDomainConnectionInput> {
  readonly name = 'start_domain_connection';
  readonly description =
    "Connect the owner's own domain (one they already own) to their site. Returns the DNS records to add at their registrar.";
  readonly input = StartDomainConnectionInputSchema;
  readonly kind = 'action';

  constructor(private readonly domains: DomainsService) {}

  label(): string {
    return 'Setting up your domain…';
  }

  async execute(ctx: ToolContext, input: StartDomainConnectionInput): Promise<ToolResult> {
    const state = await this.domains.connect(ctx.project, input.domain);
    return {
      ok: true,
      status: state.connection.status,
      hostname: state.connection.hostname,
      records: state.instructions.records,
      guideUrl: `/projects/${ctx.project.id}/domain`,
    };
  }

  toCard(result: ToolResult): ChatCard | null {
    return toDomainCard(result);
  }
}
