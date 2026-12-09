import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type AiFieldType } from '@repo/shared/app';
import { creditsToMicros, usdToMicros } from '@repo/shared/plans';
import type Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { AiBudgetService } from '../ai/ai-budget.service';
import { AiUsageService } from '../ai/ai-usage.service';
import { costUsd } from '../ai/model-catalog';
import { ModelRouter } from '../ai/model-router';
import {
  LLM_PROVIDER,
  LlmError,
  type LlmFinishReason,
  type LlmMessage,
  type LlmProvider,
  type LlmUsage,
} from '../ai/types';
import { AiBudgetExceededException } from '../common/exceptions/ai-budget-exceeded.exception';
import { AppConfigService } from '../config/app-config.service';
import { Credits } from '../edition/ports';
import type { AiKeyEntity } from '../database/entities';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AiKeysService } from './ai-keys.service';
import { AppAiError, aiErrors } from './app-ai.errors';

/** The project a call is for, and who pays: its owner at the time of the call (AK0.3). */
export interface AiProject {
  id: string;
  userId: string;
}

export interface AiCall {
  project: AiProject;
  key: AiKeyEntity;
  messages: LlmMessage[];
  maxTokens: number;
  /** The app's task (`app/ai.json`); none for the API. */
  task?: string;
  signal?: AbortSignal;
}

const EMPTY_USAGE: LlmUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 };

function addUsage(a: LlmUsage, b: LlmUsage): LlmUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    costUsd: a.costUsd + b.costUsd,
    estimatedUsd: (a.estimatedUsd ?? a.costUsd) + (b.estimatedUsd ?? b.costUsd),
    billedUsd:
      a.billedUsd == null && b.billedUsd == null ? null : (a.billedUsd ?? 0) + (b.billedUsd ?? 0),
    generationId: b.generationId ?? a.generationId ?? null,
  };
}

/** AK3.1: a task's fields as the schema the model's answer is checked against. */
export function fieldsSchema(fields: Record<string, AiFieldType>) {
  return z.object(
    Object.fromEntries(
      Object.entries(fields).map(([name, type]) => [
        name,
        type === 'string'
          ? z.string()
          : type === 'number'
            ? z.number()
            : type === 'boolean'
              ? z.boolean()
              : z.array(z.string()),
      ]),
    ),
  );
}

/**
 * AI-KEYS-PLAN AK5: every AI call of an owner's app and of their keys. Checks first (the switch, the capability, the
 * key, credits, the day's limit, the key's rate), then the model through `backend/src/ai` (purpose `app`, GLM 5.3
 * Flash), then the usage row, the credit charge (`app_ai`, real cost) and the key's counters. A call that failed
 * before the model answered costs nothing; prompts and answers are never kept (AK0.7).
 */
@Injectable()
export class AppAiService {
  private readonly logger = new Logger(AppAiService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly router: ModelRouter,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
    private readonly credits: Credits,
    @InjectDataSource() private readonly db: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  get enabled(): boolean {
    return this.config.get('ai').AI_APP_ENABLED;
  }

  get limits() {
    const ai = this.config.get('ai');
    return {
      maxOutputTokens: ai.AI_APP_MAX_OUTPUT_TOKENS,
      maxInputChars: ai.AI_APP_MAX_INPUT_CHARS,
      visitorPerMinute: ai.AI_APP_VISITOR_PER_MINUTE,
      visitorPerDay: ai.AI_APP_VISITOR_PER_DAY,
    };
  }

  /** The project when it can use AI at all: not deleted, its owner not suspended, AI on. */
  async project(projectId: string): Promise<AiProject> {
    if (!this.enabled) throw aiErrors.disabled();
    const [row] = await this.db.query<{ id: string; userId: string; capabilities: string[] }[]>(
      `SELECT p.id, p."userId", p.capabilities FROM projects p JOIN users u ON u.id = p."userId"
        WHERE p.id = $1 AND p."deletedAt" IS NULL AND u."suspendedAt" IS NULL`,
      [projectId],
    );
    if (!row) throw aiErrors.off();
    if (!(row.capabilities ?? []).includes('ai')) throw aiErrors.off();
    return { id: row.id, userId: row.userId };
  }

  /** AK3.4, AK6.1: everything that can refuse a call before the model runs. */
  async check(project: AiProject, key: AiKeyEntity): Promise<void> {
    if (key.pausedAt) throw aiErrors.paused();
    if (AiKeysService.capReached(key)) throw aiErrors.capReached();
    const ai = this.config.get('ai');
    if (!(await this.credits.canAnswer(project.userId, creditsToMicros(ai.AI_APP_MIN_CREDITS)))) {
      throw aiErrors.credits();
    }
    try {
      await this.budget.assertWithinBudget(project.userId, 'app', ai.AI_APP_DAILY_COST_LIMIT_USD);
    } catch (error) {
      if (error instanceof AiBudgetExceededException) throw aiErrors.daily();
      throw error;
    }
    await this.limit(
      `ai-app:key:${key.id}`,
      ai.AI_APP_KEY_RPM,
      60,
      () =>
        new AppAiError(
          429,
          'rate_limited',
          'Too many AI calls at once. Try again in a minute.',
          60,
        ),
    );
  }

  /**
   * A fixed-window counter in Redis: refuses past `max` in `seconds`. Fails open when Redis is down (credits and the
   * day's limit still hold).
   */
  async limit(key: string, max: number, seconds: number, error: () => AppAiError): Promise<void> {
    let count: number;
    try {
      count = Number(
        await this.redis.eval(
          `local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end;return n`,
          1,
          key,
          String(seconds),
        ),
      );
    } catch {
      return;
    }
    if (count > max) throw error();
  }

  /** One call answered in one piece: text, or (with `fields`) the checked object. */
  async complete(
    call: AiCall,
    fields?: Record<string, AiFieldType>,
  ): Promise<{ output: string | object; usage: LlmUsage; finishReason: LlmFinishReason }> {
    let usage = EMPTY_USAGE;
    let ran = false;
    const model = this.router.route('app');
    try {
      if (fields) {
        const output = await this.llm.structured({
          purpose: 'app',
          messages: call.messages,
          maxTokens: call.maxTokens,
          signal: call.signal,
          schemaName: 'answer',
          schema: fieldsSchema(fields),
          onUsage: (part) => {
            ran = true;
            usage = addUsage(usage, part);
          },
        });
        return { output, usage, finishReason: 'stop' };
      }
      const result = await this.llm.complete({
        purpose: 'app',
        messages: call.messages,
        maxTokens: call.maxTokens,
        signal: call.signal,
      });
      ran = true;
      usage = result.usage;
      return { output: result.text.trim(), usage, finishReason: result.finishReason };
    } catch (error) {
      throw this.refusal(error, ran);
    } finally {
      if (ran) await this.settle(call, model, usage);
    }
  }

  /**
   * AK4.5: a streamed call for the API. Yields text as it comes; charged once it ends, also when the caller left
   * (what the model produced until then, estimated from the text when the provider sent no usage).
   */
  async *stream(call: AiCall): AsyncGenerator<string, LlmUsage> {
    const model = this.router.route('app');
    let usage: LlmUsage | null = null;
    let text = '';
    let started = false;
    try {
      for await (const chunk of this.llm.stream({
        purpose: 'app',
        messages: call.messages,
        maxTokens: call.maxTokens,
        signal: call.signal,
      })) {
        if (chunk.type === 'text-delta') {
          started = true;
          text += chunk.text;
          yield chunk.text;
        } else if (chunk.type === 'usage') {
          usage = chunk.usage;
        }
      }
      return usage ?? EMPTY_USAGE;
    } catch (error) {
      if (!started) throw this.refusal(error, false);
      throw error;
    } finally {
      if (started || usage) {
        await this.settle(call, model, usage ?? this.estimate(call.messages, text));
      }
    }
  }

  /** The model's errors in plain words. A call that ran (a bad answer after the repair try) is still charged. */
  private refusal(error: unknown, ran: boolean): unknown {
    if (error instanceof AppAiError) return error;
    if (error instanceof LlmError) {
      this.logger.warn(`ai_app.call_failed code=${error.code} ran=${ran}`);
      if (error.code === 'CONTEXT_TOO_LONG')
        return new AppAiError(400, 'invalid_request', 'This is too long for one AI call.');
      if (error.code === 'CONTENT_FILTERED')
        return new AppAiError(400, 'invalid_request', 'The AI declined this request.');
      return aiErrors.busy();
    }
    if (ran) {
      this.logger.warn(
        `ai_app.bad_output ${error instanceof Error ? error.message : String(error)}`,
      );
      return new AppAiError(502, 'bad_output', "The AI's answer didn't fit. Try again.");
    }
    this.logger.error(
      `ai_app.call_error ${error instanceof Error ? error.message : String(error)}`,
    );
    return aiErrors.busy();
  }

  /** A dropped stream without the provider's usage: about 4 characters a token, a photo about 1,000 tokens. */
  private estimate(messages: LlmMessage[], output: string): LlmUsage {
    let chars = 0;
    let images = 0;
    for (const message of messages) {
      if (typeof message.content === 'string') chars += message.content.length;
      else
        for (const part of message.content) {
          if (part.type === 'text') chars += part.text.length;
          else images += 1;
        }
    }
    const tokens = {
      inputTokens: Math.ceil(chars / 4) + images * 1000,
      outputTokens: Math.ceil(output.length / 4),
      cachedTokens: 0,
    };
    const cost = costUsd(this.router.route('app'), tokens);
    return { ...tokens, costUsd: cost, estimatedUsd: cost, billedUsd: null };
  }

  /** AK5.1: the usage row, then the charge and the key's counters in one transaction, then the day's counter. */
  private async settle(call: AiCall, model: string, usage: LlmUsage): Promise<void> {
    try {
      await this.usage.record({
        userId: call.project.userId,
        projectId: call.project.id,
        purpose: 'app',
        model,
        usage,
        aiKeyId: call.key.id,
        aiTask: call.task ?? null,
      });
      const micros = usdToMicros(usage.costUsd);
      await this.db.transaction(async (manager) => {
        await this.credits.chargeUsage(
          manager,
          call.project.userId,
          micros,
          `ai-key:${call.key.id}${call.task ? `:${call.task}` : ''}`,
          'pages',
          'app_ai',
        );
        await AiKeysService.count(manager, call.key.id, micros);
      });
      await this.budget.addSpend(call.project.userId, usage.costUsd, 'app');
    } catch (error) {
      // Never lose the answer over the bookkeeping; the usage row (if written) is the record to reconcile from.
      this.logger.error(
        `ai_app.settle_failed keyId=${call.key.id} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
