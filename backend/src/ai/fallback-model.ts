import type { LanguageModelV4, LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { Logger } from '@nestjs/common';
import { APICallError } from 'ai';
import { AI_PROVIDER } from './providers/active';

const logger = new Logger('ai');

/** Worth another model: rate limits (429, each model has its own quota) and overload (503 "high demand"). */
function isBusy(error: unknown): boolean {
  return APICallError.isInstance(error) && [429, 500, 503].includes(error.statusCode ?? 0);
}

/** Out of credits or over the team's spending limit: that won't clear in a retry's few seconds. */
function isOutOfCredits(error: unknown): boolean {
  return (
    APICallError.isInstance(error) &&
    [403, 429].includes(error.statusCode ?? 0) &&
    /credits|spending limit/i.test(error.responseBody ?? error.message)
  );
}

/** Stops the AI SDK from backing off for ~30s on an error that can't clear, and says what to do about it. */
function withoutRetry(error: unknown): unknown {
  if (!isOutOfCredits(error)) {
    return error;
  }
  const original = error as APICallError;
  logger.error(
    `llm.out_of_credits: the ${AI_PROVIDER.label} account behind AI_API_KEY is out of credits or over its spending limit. Top up or raise the limit at ${AI_PROVIDER.consoleUrl}.`,
  );
  return new APICallError({
    message: original.message,
    url: original.url,
    requestBodyValues: original.requestBodyValues,
    statusCode: original.statusCode,
    responseHeaders: original.responseHeaders,
    responseBody: original.responseBody,
    isRetryable: false,
    cause: original,
  });
}

/** CHAT-RELIABILITY-PLAN R3.3: a text-only fallback gets the call without its images (screenshots, photos the
 * owner attached), each replaced by a short note, instead of failing on them. */
export function withoutImages(options: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  return {
    ...options,
    prompt: options.prompt.map((message) =>
      message.role === 'user'
        ? {
            ...message,
            content: message.content.map((part) =>
              part.type === 'file' && part.mediaType.startsWith('image/')
                ? {
                    type: 'text' as const,
                    text: '[An image was here; this model cannot see images.]',
                  }
                : part,
            ),
          }
        : message,
    ),
  };
}

/** A text-only model that may be handed a prompt built for one that sees images. */
export function textOnly(model: LanguageModelV4): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(withoutImages(options)),
    doStream: (options) => model.doStream(withoutImages(options)),
  };
}

/**
 * Sends a call to `primary`, and when it is rate-limited or overloaded, the same call to `fallback`. The AI SDK's
 * own retries wrap this, so every attempt tries both before backing off.
 */
export function withFallback(
  primary: LanguageModelV4,
  fallback: LanguageModelV4,
  { fallbackSeesImages = true }: { fallbackSeesImages?: boolean } = {},
): LanguageModelV4 {
  const forFallback = (options: LanguageModelV4CallOptions) =>
    fallbackSeesImages ? options : withoutImages(options);
  const run = async <T>(
    call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>,
    options: LanguageModelV4CallOptions,
  ): Promise<T> => {
    try {
      return await call(primary, options);
    } catch (error) {
      if (!isBusy(error) || options.abortSignal?.aborted) {
        throw withoutRetry(error);
      }
      logger.warn(
        `llm.fallback from=${primary.modelId} to=${fallback.modelId} status=${(error as APICallError).statusCode}`,
      );
      try {
        return await call(fallback, forFallback(options));
      } catch (fallbackError) {
        throw withoutRetry(fallbackError);
      }
    }
  };
  return {
    specificationVersion: 'v4',
    provider: primary.provider,
    modelId: primary.modelId,
    supportedUrls: primary.supportedUrls,
    doGenerate: (options) => run((model, call) => model.doGenerate(call), options),
    doStream: (options) => run((model, call) => model.doStream(call), options),
  };
}
