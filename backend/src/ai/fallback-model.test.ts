import { APICallError } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import type { LanguageModelV4 } from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { withFallback } from './fallback-model';

function failing(statusCode: number, responseBody?: string): LanguageModelV4 {
  return new MockLanguageModelV3({
    modelId: 'primary',
    doGenerate: () =>
      Promise.reject(
        new APICallError({
          message: 'busy',
          url: 'https://example.test',
          requestBodyValues: {},
          statusCode,
          responseBody,
        }),
      ),
  }) as unknown as LanguageModelV4;
}

const fallback = new MockLanguageModelV3({
  modelId: 'fallback',
  doGenerate: () =>
    Promise.resolve({
      content: [{ type: 'text', text: 'from fallback' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
}) as unknown as LanguageModelV4;

describe('withFallback', () => {
  it.each([429, 503])(
    'sends the call to the fallback when the primary answers %i',
    async (status) => {
      const result = await withFallback(failing(status), fallback).doGenerate({ prompt: [] });
      expect(result.content).toEqual([{ type: 'text', text: 'from fallback' }]);
    },
  );

  it('marks running out of credits as not worth retrying', async () => {
    const daily = failing(
      429,
      '{"error": "Your team has either used all available credits or reached its monthly spending limit."}',
    );
    const error: unknown = await Promise.resolve(
      withFallback(daily, daily).doGenerate({ prompt: [] }),
    ).catch((caught: unknown) => caught);
    expect(APICallError.isInstance(error) && error.isRetryable).toBe(false);
  });

  it('keeps other errors (a bad request stays a bad request)', async () => {
    await expect(withFallback(failing(400), fallback).doGenerate({ prompt: [] })).rejects.toThrow(
      'busy',
    );
  });
});
