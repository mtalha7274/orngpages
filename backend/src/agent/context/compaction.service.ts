import type { AgentUIMessage } from '@repo/shared/agent';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { generateText } from 'ai';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import { AiBudgetService } from '../../ai/ai-budget.service';
import { AiUsageService } from '../../ai/ai-usage.service';
import { answerTokens } from '../../ai/model-catalog';
import { ModelFactory } from '../../ai/model.factory';
import { usageFromStep } from '../../ai/usage-from-step';
import {
  AgentCompactionEntity,
  AgentRunEntity,
  AgentSessionEntity,
  type CompactionTrigger,
} from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { loadPrompt } from '../prompts/system-prompt';
import { messageTokens, selectCompactionBoundary } from './compaction-boundary';
import { renderTranscript } from './transcript';

const LOCK_TTL_SECONDS = 120;
/** AGENT-CONTEXT-PLAN AC1.1: room for the facts, decisions and open requests of a long chat (was 1,200, with a
 * 400-word rule that turned about 40k tokens of chat into about 600). The summary is re-sent with every later call,
 * so 3k rather than 4k. */
export const MAX_SUMMARY_TOKENS = 3_000;

export interface CompactionOutcome {
  compaction: AgentCompactionEntity;
  /** Messages still in the model's context after compaction. */
  kept: AgentUIMessage[];
}

/**
 * A6.5: replaces the older part of a chat's model context with a structured summary (§7.3.2). Persisted
 * messages are never touched (the owner still scrolls the full chat); only what the model reads changes.
 */
@Injectable()
export class CompactionService {
  private readonly logger = new Logger(CompactionService.name);

  constructor(
    @InjectRepository(AgentCompactionEntity)
    private readonly compactions: Repository<AgentCompactionEntity>,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    @InjectRepository(AgentSessionEntity) private readonly sessions: Repository<AgentSessionEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly models: ModelFactory,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
  ) {}

  async activeSummary(
    session: AgentSessionEntity,
  ): Promise<{ text: string; throughCreatedAt: Date } | null> {
    if (!session.activeCompactionId) {
      return null;
    }
    const row = await this.compactions.findOne({ where: { id: session.activeCompactionId } });
    return row ? { text: row.summary, throughCreatedAt: row.throughCreatedAt } : null;
  }

  /**
   * Summarizes `messages` (the chat's context since the last summary, not including the run's own trigger)
   * down to the newest few runs. Returns `null` when there's nothing worth compacting or another process is
   * already compacting this chat.
   */
  async compact(params: {
    session: AgentSessionEntity;
    messages: AgentUIMessage[];
    trigger: CompactionTrigger;
    budget: number;
    runId: string | null;
  }): Promise<CompactionOutcome | null> {
    const { session } = params;
    const boundary = selectCompactionBoundary(params.messages, params.budget, MAX_SUMMARY_TOKENS);
    if (boundary.compacted.length === 0) {
      return null;
    }
    const lockKey = `agent:compact:${session.id}`;
    const locked = await this.redis.set(lockKey, '1', 'EX', LOCK_TTL_SECONDS, 'NX');
    if (!locked) {
      return null;
    }
    try {
      const previous = await this.activeSummary(session);
      const resolved = this.models.create('utility');
      const tokensBefore = boundary.compacted.reduce(
        (sum, message) => sum + messageTokens(message),
        0,
      );
      const result = await generateText({
        model: resolved.model,
        instructions: loadPrompt('compaction.v3'),
        prompt: [
          previous ? `Previous notes:\n${previous.text}` : 'Previous notes: none.',
          `Conversation to summarize:\n${renderTranscript(boundary.compacted)}`,
        ].join('\n\n'),
        maxOutputTokens: answerTokens(resolved.modelId, MAX_SUMMARY_TOKENS),
        providerOptions: resolved.providerOptions,
        maxRetries: resolved.maxRetries,
      });
      const written = result.text.trim();
      if (!written) {
        return null;
      }
      const open = await this.openChecklist(session.id, boundary.compacted);
      // PRODUCT-REVIEW §2.8 / CHAT-BUILDER-PLAN Y7.3: the owner's unfinished list is copied in by code, not left to
      // the summary, so the next turn still sees what was asked for and not done.
      const summary =
        open.length > 0
          ? `${written}\n\n## Still not done from the owner's list\n\n${open.map((title) => `- ${title}`).join('\n')}`
          : written;
      const usage = usageFromStep(result, resolved.modelId);
      await Promise.all([
        this.usage.record({
          userId: session.userId,
          projectId: session.projectId,
          runId: params.runId,
          purpose: 'compaction',
          model: resolved.modelId,
          usage,
        }),
        usage.costUsd > 0 ? this.budget.addSpend(session.userId, usage.costUsd) : Promise.resolve(),
      ]);

      const through = boundary.compacted[boundary.compacted.length - 1]!;
      const compaction = await this.compactions.save(
        this.compactions.create({
          sessionId: session.id,
          throughMessageId: through.id,
          throughCreatedAt: new Date(through.metadata?.createdAt ?? Date.now()),
          summary,
          trigger: params.trigger,
          tokensBefore,
          tokensAfter: Math.ceil(summary.length / 3.5),
          model: resolved.modelId,
        }),
      );
      await this.sessions.update(session.id, { activeCompactionId: compaction.id });
      session.activeCompactionId = compaction.id;
      this.logger.log(
        `agent.compaction.done sessionId=${session.id} messages=${boundary.compacted.length} tokensBefore=${tokensBefore}`,
      );
      return { compaction, kept: boundary.kept };
    } catch (error) {
      this.logger.warn(
        `agent.compaction.failed sessionId=${session.id} ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    } finally {
      await this.redis.del(lockKey);
    }
  }

  /** The open items of the chat's latest checklist, when that checklist's run is among the summarized messages (a
   * newer list, still word for word in the context, speaks for itself). */
  private async openChecklist(sessionId: string, compacted: AgentUIMessage[]): Promise<string[]> {
    const latest = await this.runs
      .createQueryBuilder('run')
      .select(['run.id', 'run.requestItems'])
      .where('run.sessionId = :sessionId', { sessionId })
      .andWhere('run.requestItems IS NOT NULL')
      .andWhere('jsonb_array_length(run.requestItems) > 0')
      .orderBy('run.queuedAt', 'DESC')
      .getOne();
    if (!latest || !compacted.some((message) => message.id === latest.id)) {
      return [];
    }
    return (latest.requestItems ?? [])
      .filter((item) => item.status === 'pending' || item.status === 'in_progress')
      .map((item) => item.title);
  }
}
