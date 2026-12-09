import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

export const MCP_CLEANUP_JOB = 'cleanup';

/**
 * MCP-SERVER-PLAN 6.4, 7: the nightly tidy. Tool-call audit rows are kept 90 days; expired or revoked tokens a day; a
 * revoked connection 90 days; an app registered by DCR that nobody connected within a day (or a metadata-document app
 * unused for 30 days) is removed. Empty tables cost nothing.
 */
@Injectable()
export class McpCleanupService {
  private readonly logger = new Logger(McpCleanupService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run(): Promise<Record<string, number>> {
    const run = async (sql: string): Promise<number> => {
      const result = (await this.dataSource.query(sql)) as [unknown, number] | unknown[];
      return Array.isArray(result) && typeof result[1] === 'number' ? result[1] : 0;
    };
    const removed = {
      toolCalls: await run(
        `DELETE FROM "mcp_tool_calls" WHERE "createdAt" < now() - interval '90 days'`,
      ),
      tokens: await run(
        `DELETE FROM "mcp_tokens" WHERE "expiresAt" < now() - interval '1 day' OR "revokedAt" < now() - interval '1 day'`,
      ),
      grants: await run(`DELETE FROM "mcp_grants" WHERE "revokedAt" < now() - interval '90 days'`),
      clients: await run(
        `DELETE FROM "mcp_clients" c
          WHERE NOT EXISTS (SELECT 1 FROM "mcp_grants" g WHERE g."clientId" = c."id")
            AND ((c."kind" = 'dcr' AND c."createdAt" < now() - interval '1 day')
              OR (c."kind" = 'cimd' AND COALESCE(c."lastUsedAt", c."createdAt") < now() - interval '30 days'))`,
      ),
    };
    this.logger.log(
      `mcp.cleanup toolCalls=${removed.toolCalls} tokens=${removed.tokens} grants=${removed.grants} clients=${removed.clients}`,
    );
    return removed;
  }
}
