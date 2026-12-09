import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiUsageEntity, ProjectEntity, ProjectHistoryEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AiBudgetService } from './ai-budget.service';
import { AiJobsProcessor } from './ai-jobs.processor';
import { AiUsageService } from './ai-usage.service';
import { ModelRouter } from './model-router';
import { ModelFactory } from './model.factory';
import { OpenAiCompatibleLlmProvider } from './llm.provider';
import { LLM_PROVIDER } from './types';

/** Worker-process counterpart of `AiModule`: consumes the `ai` queue (B7.3.4, B7.4.5). No controller; never
 * imported by the api process. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectHistoryEntity, AiUsageEntity, ProjectEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.ai }),
  ],
  providers: [
    ModelRouter,
    OpenAiCompatibleLlmProvider,
    ModelFactory,
    { provide: LLM_PROVIDER, useExisting: OpenAiCompatibleLlmProvider },
    AiUsageService,
    AiBudgetService,
    AiJobsProcessor,
  ],
  exports: [LLM_PROVIDER, ModelRouter, AiUsageService, AiBudgetService],
})
export class AiWorkerModule {}
