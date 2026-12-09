import type { LanguageModelV4, LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { Logger } from '@nestjs/common';

const logger = new Logger('ai');

/** FOLLOW-THROUGH-PLAN T7.3: how long a call may stay silent before its first chunk. A healthy host starts within a
 * few seconds (the T7.2 probe: 0.6–1.5 s, one 5.8 s outlier); one step in production waited ~50 s. */
export const FIRST_CHUNK_TIMEOUT_MS = 20_000;

/** Parts the SDK makes up itself before the host has said anything. Everything else, reasoning included, is a
 * sign of life. */
const NOT_FROM_HOST = new Set(['stream-start', 'raw']);

class FirstChunkTimeoutError extends Error {
  constructor(modelId: string, ms: number) {
    super(`No reply from ${modelId} within ${ms / 1000}s.`);
    this.name = 'FirstChunkTimeoutError';
  }
}

export interface WatchdogOptions {
  timeoutMs?: number;
  /** Asked before each call: false when the turn has no time or budget left for a resend of the whole input. The
   * call then runs unwatched, since cutting it off with nothing to retry would only lose it. */
  canRetry?: () => boolean;
}

/**
 * Wraps a model so a streamed call that sends nothing within `timeoutMs` is aborted and sent once more. The provider
 * balances calls across hosts, so the retry usually lands on another one. The retry has no first-chunk limit (only
 * the runner's 120 s silence limit), so the worst case is one lost `timeoutMs`, never a failed turn. Silences after
 * the first chunk are left to the runner.
 */
export function withFirstChunkWatchdog(
  model: LanguageModelV4,
  { timeoutMs = FIRST_CHUNK_TIMEOUT_MS, canRetry = () => true }: WatchdogOptions = {},
): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(options),
    doStream: async (options) => {
      if (!canRetry()) {
        return model.doStream(options);
      }
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), timeoutMs);
      const signal = options.abortSignal
        ? AbortSignal.any([options.abortSignal, timeout.signal])
        : timeout.signal;
      const timedOut = () => timeout.signal.aborted && !options.abortSignal?.aborted;
      const started = Date.now();
      try {
        const result = await model.doStream({ ...options, abortSignal: signal });
        const reader = result.stream.getReader();
        // Hold what arrives until the first part from the host, then hand everything on.
        const held: LanguageModelV4StreamPart[] = [];
        const aborted = new Promise<never>((_, reject) => {
          const fail = () => reject(new FirstChunkTimeoutError(model.modelId, timeoutMs));
          if (timeout.signal.aborted) {
            fail();
          }
          timeout.signal.addEventListener('abort', fail, { once: true });
        });
        aborted.catch(() => undefined);
        let done = false;
        while (!done) {
          // eslint-disable-next-line no-await-in-loop -- parts are read in order until the first real one
          const next = await Promise.race([reader.read(), aborted]);
          done = next.done;
          if (next.value) {
            held.push(next.value);
            if (!NOT_FROM_HOST.has(next.value.type)) {
              break;
            }
          }
        }
        clearTimeout(timer);
        return {
          ...result,
          stream: new ReadableStream<LanguageModelV4StreamPart>({
            start(controller) {
              for (const part of held) {
                controller.enqueue(part);
              }
              if (done) {
                controller.close();
              }
            },
            async pull(controller) {
              const next = await reader.read();
              if (next.done) {
                controller.close();
              } else {
                controller.enqueue(next.value);
              }
            },
            cancel: (reason) => reader.cancel(reason),
          }),
        };
      } catch (error) {
        clearTimeout(timer);
        if (!timedOut()) {
          throw error;
        }
        logger.warn(
          `llm.first_chunk_retry model=${model.modelId} waitedMs=${Date.now() - started}`,
        );
        return model.doStream(options);
      }
    },
  };
}
