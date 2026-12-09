import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { uuidv7 } from 'uuidv7';
import type { Repository } from 'typeorm';
import { McpToolCallEntity } from '../database/entities';

export interface McpAuditEntry {
  grantId: string;
  userId: string;
  projectId: string | null;
  tool: string;
  ok: boolean;
  errorCode: string | null;
  durationMs: number;
}

/**
 * MCP-SERVER-PLAN 6.4: one row per tool call. Only names, ids, the outcome and the time: never arguments or file
 * contents (the entry type has no field for them). A failed write is logged and never fails the call.
 */
@Injectable()
export class McpAuditService {
  private readonly logger = new Logger(McpAuditService.name);

  constructor(
    @InjectRepository(McpToolCallEntity) private readonly calls: Repository<McpToolCallEntity>,
  ) {}

  async record(entry: McpAuditEntry): Promise<void> {
    const row: McpAuditEntry = {
      grantId: entry.grantId,
      userId: entry.userId,
      projectId: entry.projectId,
      tool: entry.tool,
      ok: entry.ok,
      errorCode: entry.errorCode,
      durationMs: entry.durationMs,
    };
    this.logger.log(
      `mcp.tool tool=${row.tool} ok=${row.ok} code=${row.errorCode ?? '-'} grantId=${row.grantId} projectId=${row.projectId ?? '-'} ms=${row.durationMs}`,
    );
    // `insert` skips the entity's id hook, so the id is set here.
    await this.calls.insert({ id: uuidv7(), ...row }).catch((error: unknown) => {
      this.logger.warn(`mcp.audit.failed ${String(error).slice(0, 120)}`);
    });
  }
}
