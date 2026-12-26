import { McpLeaseService } from '../mcp/mcp-lease.service';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { ProjectEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AgentController } from './agent.controller';
import { AgentStoreModule } from './agent-store.module';
import { BackendContinuationService } from './continuation/backend-continuation.service';
import { DetailsService } from './details/details.service';
import { AGENT_WATCHDOG_JOB } from './runs/run.service';
import { AgentStreamRegistry } from './stream/agent-stream.registry';

/** Api-process side of the agent harness (AGENT-PLAN A7): the REST + SSE surface. Runs themselves execute in
 * the worker (`AgentWorkerModule`). */
@Module({
  imports: [
    // Only for `ProjectAccessGuard`'s own `@InjectRepository(ProjectEntity)`.
    TypeOrmModule.forFeature([ProjectEntity]),
    AuthModule,
    AiModule,
    AgentStoreModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.agent }, { name: QUEUE_NAMES.chat }),
  ],
  controllers: [AgentController],
  // MCP-SERVER-PLAN 6.3: the outside-app lease the chat checks (Redis only).
  providers: [AgentStreamRegistry, DetailsService, McpLeaseService, BackendContinuationService],
  // EB9.3: the Supabase page tells the chat that asked.
  exports: [BackendContinuationService],
})
export class AgentModule implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.agent) private readonly agentQueue: Queue,
    @InjectQueue(QUEUE_NAMES.chat) private readonly legacyChatQueue: Queue,
  ) {}

  /** A5.8: the watchdog sweeps every minute (idempotent by scheduler id). Also retires the old chat-turn
   * watchdog's scheduler, whose processor no longer exists. */
  async onModuleInit(): Promise<void> {
    await this.agentQueue.upsertJobScheduler(
      'agent-run-watchdog',
      { every: 60_000 },
      { name: AGENT_WATCHDOG_JOB },
    );
    await this.legacyChatQueue.removeJobScheduler('chat-turn-watchdog').catch(() => false);
  }
}
