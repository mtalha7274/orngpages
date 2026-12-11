import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppDbService } from '../../apps/app-db.service';
import { VerifyProjectInputSchema, VerifyProjectTool } from '../../apps/tools/verify-project.tool';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import { AppConfigService } from '../../config/app-config.service';
import { ProjectEntity } from '../../database/entities';
import { StorageService } from '../../storage/storage.service';
import { agentToolContext } from '../server/agent-bridge';
import type { McpTestAppJob } from './screenshot-jobs';

/**
 * MCP-FIRST-PLAN MF6.5: runs `test_app` in the worker, where the browsers are, with our agent's `verify_project` code
 * (made here by hand: the agent's tool registry would find a second provider of it).
 */
@Injectable()
export class McpTestAppRunner {
  private readonly verify: VerifyProjectTool;

  constructor(
    config: AppConfigService,
    db: AppDbService,
    storage: StorageService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {
    this.verify = new VerifyProjectTool(config, db, storage, projects);
  }

  async run(job: McpTestAppJob): Promise<ToolResult> {
    // The tool checked the person's access when it queued the job (TEAMS-PLAN TM1.2: a member's AI too).
    const project = await this.projects.findOne({ where: { id: job.projectId } });
    if (!project || project.deletedAt) {
      return { ok: false, error: { code: 'NOT_FOUND', message: 'The project is gone.' } };
    }
    const input = VerifyProjectInputSchema.parse(job.input);
    return this.verify.execute(
      agentToolContext({ auth: { userId: job.userId, grantId: job.grantId } }, project),
      input,
    );
  }
}
