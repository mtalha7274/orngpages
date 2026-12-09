import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppDbModule } from '../../apps/app-db.module';
import { CodeModule } from '../../code/code.module';
import { ProjectEntity } from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { MCP_CLEANUP_JOB, McpCleanupService } from './mcp-cleanup.service';
import { ChangePictureRenderer } from './change-picture';
import { McpScreenshotProcessor } from './mcp-screenshot.processor';
import { McpTestAppRunner } from './mcp-test-app.runner';

/** MCP-SERVER-PLAN 4.5: the `mcp` queue's consumer (worker only). Idle unless an outside app asks for a screenshot or an app test. */
@Module({
  imports: [
    CodeModule,
    // MF6.5: `test_app` runs `verify_project` here, where the browsers are.
    AppDbModule,
    TypeOrmModule.forFeature([ProjectEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.mcp }),
  ],
  providers: [McpScreenshotProcessor, McpCleanupService, McpTestAppRunner, ChangePictureRenderer],
})
export class McpProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.mcp) private readonly queue: Queue) {}

  /** Nightly at 04:20, away from the other sweeps (03:00 to 04:45 are taken by assets and publishing). */
  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'mcp-cleanup',
      { pattern: '20 4 * * *' },
      { name: MCP_CLEANUP_JOB },
    );
  }
}
