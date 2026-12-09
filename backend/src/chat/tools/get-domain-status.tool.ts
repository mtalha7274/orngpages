import type { ChatCard } from '@repo/shared/agent';
import { GetDomainStatusInputSchema, type GetDomainStatusInput } from '@repo/shared/tools';
import { Injectable, NotFoundException } from '@nestjs/common';
import { DomainsService } from '../../domains/domains.service';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';
import { toDomainCard } from './domain-card';

const STATUS_SUMMARY: Record<string, string> = {
  PENDING_DNS: "We haven't seen any of the DNS records yet.",
  PARTIAL: 'Some records are set up, but not all of them yet.',
  CONNECTED: 'The domain is connected and serving the site.',
  MISCONFIGURED: "The domain was connected, but we can't verify it anymore.",
  STALE: 'We stopped checking after a few days without seeing the records. Ask to check again.',
};

/** B12.6.2. */
@Injectable()
@AgentTool()
export class GetDomainStatusTool implements IAgentTool<GetDomainStatusInput> {
  readonly name = 'get_domain_status';
  readonly description =
    "Get the status of the owner's custom domain connection, in plain words, with what's still missing.";
  readonly input = GetDomainStatusInputSchema;
  readonly kind = 'read';

  constructor(private readonly domains: DomainsService) {}

  label(): string {
    return 'Checking your domain…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    try {
      const state = await this.domains.get(ctx.project);
      return {
        ok: true,
        status: state.connection.status,
        hostname: state.connection.hostname,
        summary: STATUS_SUMMARY[state.connection.status] ?? '',
        records: state.instructions.records,
        guideUrl: `/projects/${ctx.project.id}/domain`,
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        return {
          ok: false,
          error: { code: 'NOT_CONNECTED', message: 'No domain has been connected yet.' },
        };
      }
      throw error;
    }
  }

  toCard(result: ToolResult): ChatCard | null {
    return toDomainCard(result);
  }
}
