import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ProjectEntity } from '../../../database/entities';
import { EventBus } from '../../../events/event-bus.service';
import { McpRateLimiter } from '../../../mcp/mcp-rate-limiter';
import {
  checkLimits,
  type McpCallContext,
  type McpToolDef,
  publishEffects,
} from '../../../mcp/server/tool-kit';

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: what `runTool` does around a call from an outside app, for our own chat: the same rate
 * limits, and the owner's open screens hear what changed. The run keeps its own record of every call (its steps), and
 * a Supabase change keeps its row, so there is no second audit row; Free's hourly calls are for outside apps, whose
 * work costs no credits.
 */
@Injectable()
export class SharedToolRunner {
  constructor(
    private readonly limiter: McpRateLimiter,
    private readonly events: EventBus,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  async run(
    def: McpToolDef,
    call: McpCallContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    await checkLimits(def, call.auth, this.limiter);
    const output = await def.run(call, input);
    await publishEffects(this.events, def, call);
    return output;
  }

  /** The run holds the project it started with; a tool that saved a version or changed its capabilities moved it on. */
  async refresh(project: ProjectEntity): Promise<void> {
    const now = await this.projects.findOne({
      where: { id: project.id },
      select: { id: true, codeVersionId: true, contentVersion: true, capabilities: true },
    });
    if (!now) return;
    project.codeVersionId = now.codeVersionId;
    project.contentVersion = now.contentVersion;
    project.capabilities = now.capabilities;
  }
}
