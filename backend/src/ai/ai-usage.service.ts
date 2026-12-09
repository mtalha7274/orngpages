import { Injectable, Logger } from '@nestjs/common';
import { aiCostUsd, aiTokens } from '../observability/metrics';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiUsageEntity } from '../database/entities';
import type { LlmUsage } from './types';

export interface RecordUsageParams {
  userId: string;
  projectId?: string | null;
  runId?: string | null;
  /** ORNGBOT-PLAN: a chat assistant's answer. */
  botId?: string | null;
  /** AI-KEYS-PLAN AK5.1: AI in an owner's app or an AI key's call: the key and the app's task. */
  aiKeyId?: string | null;
  aiTask?: string | null;
  purpose: string;
  model: string;
  usage: LlmUsage;
  /** FOLLOW-THROUGH-PLAN T7.1: an agent call's lane, timing, host and the provider's billed cost. */
  call?: {
    lane: string | null;
    ms: number;
    ttftMs: number | null;
    host: string | null;
    billedUsd: number | null;
  };
}

function startOfTodayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** B7.3.1: one `AiUsage` row per LLM call. Also the DB-side source of truth `AiBudgetService` reconciles its
 * Redis counter against, and what the daily report (B7.3.4) aggregates. */
@Injectable()
export class AiUsageService {
  private readonly logger = new Logger(AiUsageService.name);

  constructor(@InjectRepository(AiUsageEntity) private readonly usage: Repository<AiUsageEntity>) {}

  async record(params: RecordUsageParams): Promise<void> {
    aiCostUsd.inc({ purpose: params.purpose, model: params.model }, params.usage.costUsd);
    aiTokens.inc({ purpose: params.purpose, kind: 'input' }, params.usage.inputTokens);
    aiTokens.inc({ purpose: params.purpose, kind: 'output' }, params.usage.outputTokens);
    await this.usage.save(
      this.usage.create({
        userId: params.userId,
        projectId: params.projectId ?? null,
        runId: params.runId ?? null,
        botId: params.botId ?? null,
        aiKeyId: params.aiKeyId ?? null,
        aiTask: params.aiTask ?? null,
        purpose: params.purpose,
        model: params.model,
        inputTokens: params.usage.inputTokens,
        outputTokens: params.usage.outputTokens,
        cachedTokens: params.usage.cachedTokens,
        costUsd: params.usage.costUsd.toFixed(6),
        estimatedUsd: (params.usage.estimatedUsd ?? params.usage.costUsd).toFixed(6),
        generationId: params.usage.generationId ?? null,
        lane: params.call?.lane ?? null,
        ms: params.call?.ms ?? null,
        ttftMs: params.call?.ttftMs ?? null,
        host: params.call?.host ?? null,
        billedUsd: (params.usage.billedUsd ?? params.call?.billedUsd)?.toFixed(6) ?? null,
      }),
    );
  }

  /** PRICING-UPDATED-PLAN Z4 / Z12: what a run's model calls cost, in micro-dollars (1 credit = 10,000). `costUsd`
   * is already the provider's billed cost where it reported one. This is what the run is charged. */
  async runCostMicros(runId: string): Promise<number> {
    const { total } = (await this.usage
      .createQueryBuilder('u')
      .select('COALESCE(SUM(ROUND(u."costUsd" * 1000000)), 0)', 'total')
      .where('u.runId = :runId', { runId })
      .getRawOne<{ total: string }>())!;
    return Number(total);
  }

  /** Every model a run called, by purpose, in the order first used (development only: shown under the reply). */
  async runModels(runId: string): Promise<{ purpose: string; model: string; calls: number }[]> {
    const rows = await this.usage
      .createQueryBuilder('u')
      .select('u.purpose', 'purpose')
      .addSelect('u.model', 'model')
      .addSelect('COUNT(*)', 'calls')
      .where('u.runId = :runId', { runId })
      .groupBy('u.purpose')
      .addGroupBy('u.model')
      .orderBy('MIN(u.createdAt)', 'ASC')
      .getRawMany<{ purpose: string; model: string; calls: string }>();
    return rows.map((row) => ({
      purpose: row.purpose,
      model: row.model,
      calls: Number(row.calls),
    }));
  }

  /** Sum of `costUsd` for `userId` since UTC midnight: what `AiBudgetService` reconciles Redis against. The scam
   * check's calls (SECURITY-FIXES-PLAN SF1.5) are ours, so they don't count against the owner. */
  /** ORNGBOT-PRICING-PLAN BP0.16: OrngBot's spend is its `assistant` calls; OrngPages' is everything else. */
  /** AI-KEYS-PLAN AK5.4: AI in owners' apps (`app`) counts on its own too. */
  async totalCostToday(
    userId: string,
    product: 'pages' | 'bot' | 'app' = 'pages',
  ): Promise<number> {
    const { total } = (await this.usage
      .createQueryBuilder('u')
      .select('COALESCE(SUM(u."costUsd"), 0)', 'total')
      .where('u.userId = :userId', { userId })
      .andWhere('u.purpose <> :ours', { ours: 'safety' })
      .andWhere(
        product === 'pages' ? 'u.purpose NOT IN (:...others)' : 'u.purpose = :own',
        product === 'pages'
          ? { others: ['assistant', 'app'] }
          : { own: product === 'bot' ? 'assistant' : 'app' },
      )
      .andWhere('u.createdAt >= :since', { since: startOfTodayUtc() })
      .getRawOne<{ total: string }>())!;
    return Number(total);
  }

  /** B7.3.4: total cost, cost per active user and the top 10 spenders since UTC midnight. */
  async dailyReport(): Promise<{
    totalCostUsd: number;
    activeUsers: number;
    topSpenders: { userId: string; costUsd: number }[];
  }> {
    const rows = await this.usage
      .createQueryBuilder('u')
      .select('u.userId', 'userId')
      .addSelect('SUM(u."costUsd")', 'costUsd')
      .where('u.createdAt >= :since', { since: startOfTodayUtc() })
      .groupBy('u.userId')
      .orderBy('"costUsd"', 'DESC')
      .getRawMany<{ userId: string; costUsd: string }>();

    const totalCostUsd = rows.reduce((sum, row) => sum + Number(row.costUsd), 0);
    const topSpenders = rows
      .slice(0, 10)
      .map((row) => ({ userId: row.userId, costUsd: Number(row.costUsd) }));

    this.logger.log(
      `ai.daily_report totalCostUsd=${totalCostUsd.toFixed(4)} activeUsers=${rows.length}`,
    );
    for (const spender of topSpenders) {
      this.logger.log(
        `ai.daily_report.top_spender userId=${spender.userId} costUsd=${spender.costUsd.toFixed(4)}`,
      );
    }
    // TODO(B14): alert when totalCostUsd or a single spender crosses an ops-configured threshold.
    return { totalCostUsd, activeUsers: rows.length, topSpenders };
  }
}
