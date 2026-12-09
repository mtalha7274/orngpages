import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiBudgetService } from '../../../ai/ai-budget.service';
import { AiUsageService, type RecordUsageParams } from '../../../ai/ai-usage.service';
import type { LlmUsage } from '../../../ai/types';
import { AgentRunEntity, AgentSessionEntity } from '../../../database/entities';
import { SessionService } from '../../sessions/session.service';

/** PRODUCT-REVIEW §2.1: Every model call's tokens and cost: the usage log, the owner's daily budget and the run's totals. */
@Injectable()
export class RunUsage {
  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
    private readonly sessions: SessionService,
  ) {}

  /** One model call's tokens and cost: the usage log, the owner's daily budget and the run's totals. */
  async record(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    model: string,
    usage: LlmUsage,
    call?: RecordUsageParams['call'],
  ): Promise<void> {
    await Promise.all([
      this.usage.record({
        userId: run.userId,
        projectId: run.projectId,
        runId: run.id,
        purpose: 'chat',
        model,
        usage,
        call,
      }),
      usage.costUsd > 0 ? this.budget.addSpend(run.userId, usage.costUsd) : Promise.resolve(),
      this.runs.increment({ id: run.id }, 'stepCount', 1),
      this.runs.update(run.id, { heartbeatAt: new Date() }),
      usage.inputTokens > 0
        ? this.sessions.recordContextTokens(session.id, usage.inputTokens)
        : Promise.resolve(),
    ]);
    await this.runs
      .createQueryBuilder()
      .update()
      .set({
        inputTokens: () => `"inputTokens" + ${usage.inputTokens}`,
        outputTokens: () => `"outputTokens" + ${usage.outputTokens}`,
        cachedTokens: () => `"cachedTokens" + ${usage.cachedTokens}`,
        costUsd: () => `"costUsd" + ${usage.costUsd.toFixed(6)}`,
      })
      .where('id = :id', { id: run.id })
      .execute();
  }

  /** A call outside the lane's tool loop (the router): its cost and tokens count toward the run, not as a step.
   * PRODUCT-REVIEW §2.1: the router's call was billed to the owner but missing from the run's own cost. */
  async addToRun(runId: string, usage: LlmUsage): Promise<void> {
    await this.runs
      .createQueryBuilder()
      .update()
      .set({
        inputTokens: () => `"inputTokens" + ${usage.inputTokens}`,
        outputTokens: () => `"outputTokens" + ${usage.outputTokens}`,
        cachedTokens: () => `"cachedTokens" + ${usage.cachedTokens}`,
        costUsd: () => `"costUsd" + ${usage.costUsd.toFixed(6)}`,
      })
      .where('id = :id', { id: runId })
      .execute();
  }
}
