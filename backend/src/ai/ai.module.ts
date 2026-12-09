import { EmbeddingsProvider } from './embeddings.provider';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { AiUsageEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AiBudgetService } from './ai-budget.service';
import { AiUsageService } from './ai-usage.service';
import { ModelRouter } from './model-router';
import { ModelFactory } from './model.factory';
import { OpenAiCompatibleLlmProvider } from './llm.provider';
import { LLM_PROVIDER } from './types';

/** B7.1.3: binds `LlmProvider` → `OpenAiCompatibleLlmProvider`. Tests override this provider with `FakeLlmProvider`
 * (`test/fakes/fake-llm-provider.ts`) instead of importing this module. Also home to usage recording and
 * budget enforcement (B7.3), since every call site of `LlmProvider` needs both anyway. */
@Module({
  imports: [
    TypeOrmModule.forFeature([AiUsageEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.ai }),
  ],
  providers: [
    ModelRouter,
    OpenAiCompatibleLlmProvider,
    ModelFactory,
    { provide: LLM_PROVIDER, useExisting: OpenAiCompatibleLlmProvider },
    AiUsageService,
    AiBudgetService,
    EmbeddingsProvider,
  ],
  exports: [
    LLM_PROVIDER,
    ModelRouter,
    ModelFactory,
    AiUsageService,
    AiBudgetService,
    EmbeddingsProvider,
  ],
})
export class AiModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.ai) private readonly aiQueue: Queue) {}

  /** Schedules the daily usage report (B7.3.4). Idempotent by scheduler id, like the asset orphan sweep. */
  async onModuleInit(): Promise<void> {
    await this.aiQueue.upsertJobScheduler(
      'ai-daily-report',
      { pattern: '0 1 * * *' },
      { name: 'daily-report' },
    );
  }
}
