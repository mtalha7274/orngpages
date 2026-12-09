import { APICallError, RetryError } from 'ai';
import { usageWithCost } from './model-catalog';
import { LlmError, type LlmUsage } from './types';

interface StepLike {
  usage: {
    inputTokens?: number | undefined;
    outputTokens?: number | undefined;
    inputTokenDetails?: { cacheReadTokens?: number | undefined } | undefined;
  };
  providerMetadata?: Record<string, unknown> | undefined;
  response?: { id?: string | undefined } | undefined;
}

/** Z12: what OpenRouter billed for the call (its usage accounting, `usage: { include: true }`), or null. */
export function billedUsdOf(providerMetadata: Record<string, unknown> | undefined): number | null {
  const cost = (providerMetadata?.openrouter as { usage?: { cost?: unknown } } | undefined)?.usage
    ?.cost;
  return typeof cost === 'number' && Number.isFinite(cost) ? cost : null;
}

/** A3.3 / Z12: an AI SDK step's usage → our `LlmUsage`, costed at what the provider billed, or at the model
 * catalog's price when it didn't say. Cached tokens are the prompt-cache hits the provider reports. Every agent,
 * router, compaction and title call goes through here, so none can skip the billed cost. */
export function usageFromStep(step: StepLike, modelId: string): LlmUsage {
  const tokens = {
    inputTokens: step.usage.inputTokens ?? 0,
    outputTokens: step.usage.outputTokens ?? 0,
    cachedTokens: step.usage.inputTokenDetails?.cacheReadTokens ?? 0,
  };
  return usageWithCost(modelId, tokens, {
    billedUsd: billedUsdOf(step.providerMetadata),
    generationId: step.response?.id ?? null,
  });
}

/** A3.4: AI SDK / provider errors → the existing `LlmErrorCode`s, so owner-facing copy keeps working. */
export function toLlmError(error: unknown): LlmError {
  if (error instanceof LlmError) {
    return error;
  }
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(cause)) {
    const status = cause.statusCode ?? 0;
    const message = cause.message ?? '';
    if (status === 429) {
      return new LlmError(
        'RATE_LIMITED',
        'The model provider is rate-limiting us right now.',
        cause,
      );
    }
    // Covers the OpenAI-style wording and "… exceeds the maximum number of tokens allowed" / "prompt is too long".
    if (
      /context length|maximum context|too many tokens|exceeds the maximum number of tokens|prompt is too long/i.test(
        message,
      )
    ) {
      return new LlmError(
        'CONTEXT_TOO_LONG',
        'This conversation is too long. Try starting a new chat.',
        cause,
      );
    }
    if (status === 408 || status === 504) {
      return new LlmError('TIMEOUT', 'The model provider took too long to respond.', cause);
    }
    if (status >= 500) {
      return new LlmError(
        'PROVIDER_UNAVAILABLE',
        'The model provider is temporarily unavailable.',
        cause,
      );
    }
    return new LlmError('UNKNOWN', message, cause);
  }
  if (cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')) {
    return new LlmError('TIMEOUT', 'The model provider took too long to respond.', cause);
  }
  return new LlmError('UNKNOWN', cause instanceof Error ? cause.message : String(cause), cause);
}
