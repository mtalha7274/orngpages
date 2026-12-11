import type { GetDomainStatusTool } from '../../chat/tools/get-domain-status.tool';
import type { ProjectEntity } from '../../database/entities';
import type { McpAuth } from '../oauth/oauth.service';
import { agentToolContext } from './agent-bridge';

/** MCP-FIRST-PLAN MF6.3: the custom domain for `get_project` (MF0.8), from our agent's `get_domain_status`; null when none. */
export async function domainStatus(
  tool: GetDomainStatusTool,
  auth: Pick<McpAuth, 'userId' | 'grantId'>,
  project: ProjectEntity,
): Promise<{ hostname: string; status: string; summary: string } | null> {
  const result = await tool.execute(agentToolContext({ auth }, project));
  if (!result.ok) return null;
  return {
    hostname: String(result.hostname),
    status: String(result.status),
    summary: String(result.summary),
  };
}
