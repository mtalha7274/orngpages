import { Injectable, Logger } from '@nestjs/common';
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  BadRequestError,
  InternalServerError,
  RateLimitError,
} from 'openai';
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import { z } from 'zod';
import { AppConfigService } from '../config/app-config.service';
import { toOpenAiMessages, toOpenAiTools } from './convert';
import { answerTokens, effortFor, usageWithCost } from './model-catalog';
import { ModelRouter } from './model-router';
import { AI_PROVIDER } from './providers/active';
import type {
  LlmCompleteResult,
  LlmError as LlmErrorType,
  LlmFinishReason,
  LlmProvider,
  LlmRequest,
  LlmStreamChunk,
  LlmToolCall,
  LlmUsage,
  StructuredRequest,
} from './types';
import { LlmError } from './types';

const CONNECT_TIMEOUT_MS = 10_000;
const FIRST_CHUNK_TIMEOUT_MS = 30_000;
const TOTAL_TIMEOUT_MS = 120_000;
const MAX_RETRIES = 2;

interface CompletionUsage {
  prompt_tokens: number;
  completion_tokens: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
  /** Z12: what the provider billed, when it reports it (OpenRouter with usage accounting on). */
  cost?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function jitteredBackoff(attempt: number): number {
  const base = 500 * 2 ** attempt;
  return base + Math.floor(Math.random() * base * 0.5);
}

function mapFinishReason(reason: ChatCompletionChunk.Choice['finish_reason']): LlmFinishReason {
  switch (reason) {
    case 'tool_calls':
      return 'tool_calls';
    case 'length':
      return 'length';
    case 'content_filter':
      return 'content_filter';
    default:
      return 'stop';
  }
}

function mapUsage(raw: CompletionUsage, model: string, generationId: string | null): LlmUsage {
  const tokens = {
    inputTokens: raw.prompt_tokens,
    outputTokens: raw.completion_tokens,
    cachedTokens: raw.prompt_tokens_details?.cached_tokens ?? 0,
  };
  return usageWithCost(model, tokens, {
    billedUsd: typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? raw.cost : null,
    generationId,
  });
}

/** B7.2.5: maps every failure mode to a typed `LlmError` — callers never see a raw SDK/HTTP error. */
function mapError(error: unknown): LlmErrorType {
  if (error instanceof LlmError) {
    return error;
  }
  if (error instanceof RateLimitError) {
    return new LlmError('RATE_LIMITED', 'The model provider is rate-limiting us right now.', error);
  }
  if (error instanceof BadRequestError) {
    const message = error.message ?? '';
    if (/context length|maximum context|too many tokens|context_length_exceeded/i.test(message)) {
      return new LlmError(
        'CONTEXT_TOO_LONG',
        'This conversation is too long. Try starting a new one.',
        error,
      );
    }
    return new LlmError('UNKNOWN', message, error);
  }
  if (error instanceof APIConnectionTimeoutError || error instanceof APIUserAbortError) {
    return new LlmError('TIMEOUT', 'The model provider took too long to respond.', error);
  }
  if (error instanceof InternalServerError || error instanceof APIConnectionError) {
    return new LlmError(
      'PROVIDER_UNAVAILABLE',
      'The model provider is temporarily unavailable.',
      error,
    );
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return new LlmError('TIMEOUT', 'The model provider took too long to respond.', error);
  }
  return new LlmError('UNKNOWN', error instanceof Error ? error.message : String(error), error);
}

/** Drafts and chat replies are far smaller than the model's output limit; the cap bounds a runaway's cost. */
const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

/** B7.2: `LlmProvider` over the active provider's OpenAI-compatible endpoint (`providers/active.ts`). The AI's chat runs go
 * through the AI SDK (`ModelFactory`, AGENT-PLAN A3); this still serves drafts, suggestions and memory
 * condensing. TODO: migrate those callers to `ModelFactory` too (AGENT-PLAN A3.5). */
@Injectable()
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  private readonly logger = new Logger(OpenAiCompatibleLlmProvider.name);
  private made: { key: string; client: OpenAI } | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly modelRouter: ModelRouter,
  ) {}

  /** Made again when the key changes (OPEN-SOURCE-PLAN OS2.2: a self-hosted owner's Keys page). */
  private get client(): OpenAI {
    // The SDK refuses to construct without a key; calls are stopped in `assertCanCall` instead.
    const key = this.config.get('ai').AI_API_KEY ?? 'unset';
    if (this.made?.key !== key) {
      this.made = {
        key,
        client: new OpenAI({
          apiKey: key,
          baseURL: AI_PROVIDER.openAiCompatible.baseURL,
          // We implement our own retry policy (B7.2.4: only before the first streamed chunk, max 2) — the
          // SDK's own default retries would double up with it and don't know about "before first chunk".
          maxRetries: 0,
        }),
      };
    }
    return this.made.client;
  }

  /** Callers fall back to their no-AI path (suggestions use a template, memory condensing skips). */
  private assertCanCall(): void {
    const { AI_FAKE_MODEL, AI_API_KEY } = this.config.get('ai');
    if (AI_FAKE_MODEL) {
      throw new Error('AI_FAKE_MODEL is on: the legacy provider makes no calls.');
    }
    if (!AI_API_KEY) {
      throw new LlmError('PROVIDER_UNAVAILABLE', 'AI_API_KEY is not set.');
    }
  }

  async *stream(req: LlmRequest): AsyncIterable<LlmStreamChunk> {
    this.assertCanCall();
    const model = req.model ?? this.modelRouter.route(req.purpose);
    const params = this.buildParams(req, model);

    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const signal = req.signal
        ? AbortSignal.any([controller.signal, req.signal])
        : controller.signal;
      const start = Date.now();
      let receivedFirstChunk = false;
      const totalTimer = setTimeout(() => controller.abort(), TOTAL_TIMEOUT_MS);
      const connectTimer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);
      let firstChunkTimer: ReturnType<typeof setTimeout> | undefined;

      try {
        // eslint-disable-next-line no-await-in-loop -- each retry attempt depends on the previous one's failure
        const completionStream = await this.client.chat.completions.create(params, { signal });
        clearTimeout(connectTimer);
        firstChunkTimer = setTimeout(() => controller.abort(), FIRST_CHUNK_TIMEOUT_MS);

        const toolCalls = new Map<number, { id: string; name: string; args: string }>();
        let finishReason: LlmFinishReason = 'stop';
        let sawText = false;
        let rawFinish: string | null = null;

        // eslint-disable-next-line no-await-in-loop -- streaming chunks in order is the whole point
        for await (const chunk of completionStream) {
          if (!receivedFirstChunk) {
            receivedFirstChunk = true;
            clearTimeout(firstChunkTimer);
          }
          const choice = chunk.choices[0];
          if (choice?.delta.content) {
            sawText = true;
            yield { type: 'text-delta', text: choice.delta.content };
          }
          for (const delta of choice?.delta.tool_calls ?? []) {
            const existing = toolCalls.get(delta.index);
            const id = delta.id ?? existing?.id ?? '';
            const name = delta.function?.name ?? existing?.name ?? '';
            const argsDelta = delta.function?.arguments ?? '';
            toolCalls.set(delta.index, { id, name, args: (existing?.args ?? '') + argsDelta });
            yield {
              type: 'tool-call-delta',
              index: delta.index,
              id: delta.id,
              name: delta.function?.name,
              argumentsDelta: delta.function?.arguments,
            };
          }
          if (choice?.finish_reason) {
            if (choice.finish_reason === 'content_filter') {
              throw new LlmError(
                'CONTENT_FILTERED',
                "This request was blocked by the model provider's content filter.",
              );
            }
            finishReason = mapFinishReason(choice.finish_reason);
            rawFinish = choice.finish_reason;
          }
          if (chunk.usage) {
            yield {
              type: 'usage',
              usage: mapUsage(chunk.usage, model, chunk.id || null),
            };
          }
        }

        if (!sawText && toolCalls.size === 0) {
          this.logger.warn(`llm.empty_response model=${model} finish=${rawFinish ?? 'none'}`);
        }
        // Some providers stream tool calls but report finish_reason `stop`; the calls still count.
        if (toolCalls.size > 0) {
          finishReason = 'tool_calls';
          for (const [index, call] of toolCalls) {
            let parsedArgs: Record<string, unknown>;
            try {
              parsedArgs =
                call.args.length > 0 ? (JSON.parse(call.args) as Record<string, unknown>) : {};
            } catch {
              throw new LlmError(
                'INVALID_TOOL_ARGS',
                `The model produced invalid arguments for tool call ${index}.`,
              );
            }
            yield {
              type: 'tool-call-complete',
              toolCall: { id: call.id, name: call.name, arguments: parsedArgs },
            };
          }
        }

        yield { type: 'finish', reason: finishReason };
        clearTimeout(totalTimer);
        this.logger.log(
          `llm.call model=${model} purpose=${req.purpose} latencyMs=${Date.now() - start}`,
        );
        return;
      } catch (error) {
        clearTimeout(totalTimer);
        clearTimeout(connectTimer);
        clearTimeout(firstChunkTimer);
        const mapped = mapError(error);
        const retriable =
          !receivedFirstChunk &&
          attempt < MAX_RETRIES &&
          (mapped.code === 'RATE_LIMITED' || mapped.code === 'PROVIDER_UNAVAILABLE');
        if (retriable) {
          this.logger.warn(`llm.retry model=${model} attempt=${attempt + 1} code=${mapped.code}`);
          // eslint-disable-next-line no-await-in-loop -- deliberately sequential backoff before the next attempt
          await sleep(jitteredBackoff(attempt));
          continue;
        }
        throw mapped;
      }
    }
  }

  async complete(req: LlmRequest): Promise<LlmCompleteResult> {
    let text = '';
    const toolCalls: LlmToolCall[] = [];
    let finishReason: LlmFinishReason = 'stop';
    let usage: LlmUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 };

    for await (const chunk of this.stream(req)) {
      if (chunk.type === 'text-delta') {
        text += chunk.text;
      } else if (chunk.type === 'tool-call-complete') {
        toolCalls.push(chunk.toolCall);
      } else if (chunk.type === 'usage') {
        usage = chunk.usage;
      } else if (chunk.type === 'finish') {
        finishReason = chunk.reason;
      }
    }
    return { text, toolCalls, finishReason, usage };
  }

  /** B7.2.7: `response_format: json_schema`, with one repair retry and a forced-tool-call fallback for
   * models that reject `json_schema` outright. */
  async structured<T>(req: StructuredRequest<T>): Promise<T> {
    this.assertCanCall();
    const model = req.model ?? this.modelRouter.route(req.purpose);
    const jsonSchema = z.toJSONSchema(req.schema, { target: 'draft-7' }) as Record<string, unknown>;

    try {
      return await this.structuredViaResponseFormat(req, model, jsonSchema);
    } catch (error) {
      if (error instanceof LlmError) {
        throw error;
      }
      this.logger.warn(
        `llm.structured_fallback model=${model} reason=${error instanceof Error ? error.message : String(error)}`,
      );
      return this.structuredViaForcedTool(req, model, jsonSchema);
    }
  }

  private async structuredViaResponseFormat<T>(
    req: StructuredRequest<T>,
    model: string,
    jsonSchema: Record<string, unknown>,
  ): Promise<T> {
    const messages = toOpenAiMessages(req.messages);
    const responseFormat = {
      type: 'json_schema' as const,
      json_schema: { name: req.schemaName, schema: jsonSchema, strict: true },
    };
    const response = await this.client.chat.completions.create(
      {
        model,
        messages,
        response_format: responseFormat,
        max_tokens: answerTokens(model, req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS),
        ...this.reasoningParams(req.purpose, model),
        ...this.routingParams(req.purpose),
        stream: false,
      },
      { signal: req.signal },
    );
    this.reportUsage(req, response, model);
    const raw = response.choices?.[0]?.message.content ?? '{}';
    const parsed = req.schema.safeParse(JSON.parse(raw));
    if (parsed.success) {
      return parsed.data;
    }

    // One repair retry (B7.2.7): feed the validation errors back and ask again.
    const repairMessages: ChatCompletionMessageParam[] = [
      ...messages,
      { role: 'assistant', content: raw },
      {
        role: 'user',
        content: `That didn't match the required schema. Validation errors:\n${z.prettifyError(parsed.error)}\nPlease respond again with corrected JSON.`,
      },
    ];
    const repaired = await this.client.chat.completions.create(
      {
        model,
        messages: repairMessages,
        response_format: responseFormat,
        max_tokens: answerTokens(model, req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS),
        ...this.reasoningParams(req.purpose, model),
        ...this.routingParams(req.purpose),
        stream: false,
      },
      { signal: req.signal },
    );
    this.reportUsage(req, repaired, model);
    const repairedRaw = repaired.choices?.[0]?.message.content ?? '{}';
    const repairedParsed = req.schema.safeParse(JSON.parse(repairedRaw));
    if (!repairedParsed.success) {
      throw new LlmError(
        'UNKNOWN',
        'The model could not produce valid structured output after a repair attempt.',
      );
    }
    return repairedParsed.data;
  }

  private async structuredViaForcedTool<T>(
    req: StructuredRequest<T>,
    model: string,
    jsonSchema: Record<string, unknown>,
  ): Promise<T> {
    const messages = toOpenAiMessages(req.messages);
    const response = await this.client.chat.completions.create(
      {
        model,
        messages,
        tools: [
          {
            type: 'function',
            function: {
              name: req.schemaName,
              description: 'Produce the required structured output.',
              parameters: jsonSchema,
            },
          },
        ],
        tool_choice: { type: 'function', function: { name: req.schemaName } },
        max_tokens: answerTokens(model, req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS),
        ...this.reasoningParams(req.purpose, model),
        ...this.routingParams(req.purpose),
        stream: false,
      },
      { signal: req.signal },
    );
    this.reportUsage(req, response, model);
    const call = response.choices?.[0]?.message.tool_calls?.[0];
    if (!call || call.type !== 'function') {
      throw new LlmError('UNKNOWN', 'The model did not return the forced tool call.');
    }
    const parsed = req.schema.safeParse(JSON.parse(call.function.arguments));
    if (!parsed.success) {
      throw new LlmError(
        'UNKNOWN',
        'The model could not produce valid structured output via the forced-tool fallback.',
      );
    }
    return parsed.data;
  }

  /** SECURITY-FIXES-PLAN SF1.5: a structured call's usage, for callers that record it (`onUsage`). */
  private reportUsage<T>(
    req: StructuredRequest<T>,
    response: { id?: string; usage?: CompletionUsage | null },
    model: string,
  ): void {
    if (req.onUsage && response.usage) {
      req.onUsage(mapUsage(response.usage, model, response.id ?? null));
    }
  }

  private buildParams(req: LlmRequest, model: string): ChatCompletionCreateParamsStreaming {
    return {
      model,
      messages: toOpenAiMessages(req.messages),
      tools: toOpenAiTools(req.tools),
      tool_choice: req.toolChoice,
      max_tokens: answerTokens(model, req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS),
      ...this.reasoningParams(req.purpose, model),
      ...this.routingParams(req.purpose),
      ...AI_PROVIDER.openAiCompatible.usageParams,
      stream: true,
      stream_options: { include_usage: true },
    };
  }

  /** FOLLOW-THROUGH-PLAN T7.2: the provider's host rules, in its body field (drafts reuse the chat lane's). */
  private routingParams(purpose: LlmRequest['purpose']): Record<string, unknown> {
    const param = AI_PROVIDER.openAiCompatible.routingParam;
    if (!this.config.get('ai').AI_PROVIDER_ROUTING || !AI_PROVIDER.routing || !param) {
      return {};
    }
    return {
      [param]: AI_PROVIDER.routing(
        purpose === 'draft' || purpose === 'assistant' || purpose === 'app' ? 'chat' : purpose,
      ),
    };
  }

  /** Each purpose reasons as configured (grok-4.3 reasons unless told `none`, AI-COST-PLAN Q4.1), in the body
   * fields the provider reads. An empty setting, or a provider without the parameter, sends nothing. */
  private reasoningParams(purpose: LlmRequest['purpose'], model: string): Record<string, unknown> {
    const config = this.config.get('ai');
    const effort =
      purpose === 'utility'
        ? config.AI_REASONING_EFFORT_UTILITY
        : purpose === 'build'
          ? config.AI_REASONING_EFFORT_BUILD
          : purpose === 'assistant'
            ? config.AI_REASONING_EFFORT_ASSISTANT
            : purpose === 'app'
              ? config.AI_REASONING_EFFORT_APP
              : config.AI_REASONING_EFFORT;
    const params = AI_PROVIDER.openAiCompatible.reasoningParams;
    return effort && params ? params(effortFor(model, effort)) : {};
  }
}
