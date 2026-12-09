import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AI_TEST_ENV } from '../../test/fakes/ai-env';
import { AppConfigService } from '../config/app-config.service';
import { ModelRouter } from './model-router';
import { OpenAiCompatibleLlmProvider } from './llm.provider';
import { AI_PROVIDER } from './providers/active';
import { LlmError, type LlmRequest, type LlmStreamChunk } from './types';
import type { AiProvider } from './providers/provider';

// These tests pin the xAI plugin, whichever provider `active.ts` picks.
vi.mock('./providers/active', async () => ({
  AI_PROVIDER: (await vi.importActual<{ xai: AiProvider }>('./providers/xai')).xai,
}));

function config(overrides: Record<string, string> = {}): AppConfigService {
  return new AppConfigService({
    ...AI_TEST_ENV,
    AI_API_KEY: 'test-key',
    AI_MODEL_CHAT: 'test/chat-model',
    AI_MODEL_UTILITY: 'test/utility-model',
    APP_URL: 'https://app.test',
    API_URL: 'https://api.test',
    ROOT_DOMAIN: 'test.example',
    ...overrides,
  });
}

function provider(overrides?: Record<string, string>): OpenAiCompatibleLlmProvider {
  const cfg = config(overrides);
  return new OpenAiCompatibleLlmProvider(cfg, new ModelRouter(cfg));
}

/** A recorded OpenAI-compatible SSE stream (B7.5.1): one `data:` line per chunk, `[DONE]` last. */
function sseResponse(chunks: unknown[], init?: ResponseInit): Response {
  const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
    ...init,
  });
}

function textChunk(content: string, finish?: string) {
  return {
    id: '1',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test/chat-model',
    choices: [{ index: 0, delta: { content }, finish_reason: finish ?? null }],
  };
}

function usageChunk(
  promptTokens: number,
  completionTokens: number,
  cachedTokens = 0,
  cost?: number,
) {
  return {
    id: '1',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test/chat-model',
    choices: [],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      prompt_tokens_details: { cached_tokens: cachedTokens },
      ...(cost === undefined ? {} : { cost }),
    },
  };
}

function toolCallDeltaChunk(
  index: number,
  delta: { id?: string; name?: string; arguments?: string },
  finish?: string,
) {
  return {
    id: '1',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test/chat-model',
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            { index, id: delta.id, function: { name: delta.name, arguments: delta.arguments } },
          ],
        },
        finish_reason: finish ?? null,
      },
    ],
  };
}

async function collect(iterable: AsyncIterable<LlmStreamChunk>): Promise<LlmStreamChunk[]> {
  const chunks: LlmStreamChunk[] = [];
  for await (const chunk of iterable) {
    chunks.push(chunk);
  }
  return chunks;
}

const REQUEST: LlmRequest = { purpose: 'chat', messages: [{ role: 'user', content: 'hi' }] };

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function completion(content: string) {
  return {
    id: '1',
    object: 'chat.completion',
    created: 0,
    model: 'test/utility-model',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  };
}

describe('OpenAiCompatibleLlmProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('streams text deltas and a final usage/finish chunk', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        textChunk('Hello'),
        textChunk(', world'),
        textChunk('', 'stop'),
        usageChunk(10, 5, 2),
      ]),
    );

    const chunks = await collect(provider().stream(REQUEST));
    expect(chunks).toEqual([
      { type: 'text-delta', text: 'Hello' },
      { type: 'text-delta', text: ', world' },
      {
        type: 'usage',
        // Priced from the catalog; an unknown model gets the highest known price ($1.5 / $9 / $0.15 per 1M).
        usage: {
          inputTokens: 10,
          outputTokens: 5,
          cachedTokens: 2,
          costUsd: 77e-6,
          estimatedUsd: 77e-6,
          billedUsd: null,
          generationId: '1',
        },
      },
      { type: 'finish', reason: 'stop' },
    ]);
  });

  it('Z12: costs a call at what the provider billed, keeping the estimate', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([textChunk('ok', 'stop'), usageChunk(10, 5, 2, 0.0005)]),
    );
    const chunks = await collect(provider().stream(REQUEST));
    expect(chunks).toContainEqual({
      type: 'usage',
      usage: expect.objectContaining({ costUsd: 0.0005, billedUsd: 0.0005, estimatedUsd: 77e-6 }),
    });
  });

  it("calls xAI's OpenAI-compatible endpoint with the configured reasoning effort", async () => {
    fetchMock.mockResolvedValueOnce(sseResponse([textChunk('Hi', 'stop')]));
    await collect(provider({ AI_REASONING_EFFORT: 'medium' }).stream(REQUEST));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url instanceof Request ? url.url : url.toString()).toBe(
      `${AI_PROVIDER.openAiCompatible.baseURL}chat/completions`,
    );
    expect(JSON.parse(init?.body as string)).toMatchObject({
      model: 'test/chat-model',
      reasoning_effort: 'medium',
      stream_options: { include_usage: true },
    });
  });

  it('reasons at medium by default for chat calls (AGENT-QUALITY-PLAN AQ2.2)', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse([textChunk('Hi', 'stop')]));
    await collect(provider().stream(REQUEST));
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(init?.body as string)).toHaveProperty('reasoning_effort', 'medium');
  });

  it('can still turn reasoning off (grok-4.3 reasons unless told not to)', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse([textChunk('Hi', 'stop')]));
    await collect(provider({ AI_REASONING_EFFORT: 'none' }).stream(REQUEST));
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(init?.body as string)).toHaveProperty('reasoning_effort', 'none');
  });

  it('accumulates a single tool call across fragmented argument deltas', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        toolCallDeltaChunk(0, { id: 'call_1', name: 'set_headline', arguments: '' }),
        toolCallDeltaChunk(0, { arguments: '{"head' }),
        toolCallDeltaChunk(0, { arguments: 'line":"Hi ' }),
        toolCallDeltaChunk(0, { arguments: 'there"}' }, 'tool_calls'),
        usageChunk(20, 8),
      ]),
    );

    const chunks = await collect(provider().stream(REQUEST));
    const complete = chunks.find((chunk) => chunk.type === 'tool-call-complete');
    expect(complete).toEqual({
      type: 'tool-call-complete',
      toolCall: { id: 'call_1', name: 'set_headline', arguments: { headline: 'Hi there' } },
    });
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: 'tool_calls' });
  });

  it('accumulates parallel tool calls by index independently', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        toolCallDeltaChunk(0, { id: 'call_a', name: 'set_headline', arguments: '{"a"' }),
        toolCallDeltaChunk(1, { id: 'call_b', name: 'set_subheadline', arguments: '{"b"' }),
        toolCallDeltaChunk(0, { arguments: ':1}' }),
        toolCallDeltaChunk(1, { arguments: ':2}' }, 'tool_calls'),
      ]),
    );

    const chunks = await collect(provider().stream(REQUEST));
    const completes = chunks
      .filter((chunk) => chunk.type === 'tool-call-complete')
      .map((chunk) => chunk.toolCall);
    expect(completes).toEqual([
      { id: 'call_a', name: 'set_headline', arguments: { a: 1 } },
      { id: 'call_b', name: 'set_subheadline', arguments: { b: 2 } },
    ]);
  });

  it('throws INVALID_TOOL_ARGS when the accumulated arguments are not valid JSON', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        toolCallDeltaChunk(
          0,
          { id: 'call_1', name: 'set_headline', arguments: '{not json' },
          'tool_calls',
        ),
      ]),
    );

    await expect(collect(provider().stream(REQUEST))).rejects.toMatchObject({
      code: 'INVALID_TOOL_ARGS',
    });
  });

  it('throws CONTENT_FILTERED instead of a normal finish when the model is content-filtered', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([textChunk('par', undefined), textChunk('', 'content_filter')]),
    );
    await expect(collect(provider().stream(REQUEST))).rejects.toMatchObject({
      code: 'CONTENT_FILTERED',
    });
  });

  it('does not retry once a chunk has already streamed (B7.5.2)', async () => {
    // A stream that yields one chunk, then the underlying response body errors.
    const errorStream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify(textChunk('partial'))}\n\n`),
        );
        controller.error(new Error('connection reset'));
      },
    });
    fetchMock.mockResolvedValueOnce(
      new Response(errorStream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    );

    await expect(collect(provider().stream(REQUEST))).rejects.toBeInstanceOf(Error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 429 before the first chunk, then succeeds (B7.5.2)', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }),
      )
      .mockResolvedValueOnce(sseResponse([textChunk('ok', 'stop'), usageChunk(1, 1)]));

    const resultPromise = collect(provider().stream(REQUEST));
    await vi.advanceTimersByTimeAsync(5_000);
    const chunks = await resultPromise;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text === 'ok')).toBe(true);
  });

  it('gives up after the max retries and maps the error to RATE_LIMITED', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }),
    );

    const resultPromise = collect(provider().stream(REQUEST)).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(20_000);
    const error = await resultPromise;

    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe('RATE_LIMITED');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('structured() validates against the schema via response_format', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: '1',
          object: 'chat.completion',
          created: 0,
          model: 'test/utility-model',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: '{"headline":"Sparkling pools"}' },
              finish_reason: 'stop',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await provider().structured({
      purpose: 'utility',
      messages: [{ role: 'user', content: 'give me a headline' }],
      schemaName: 'headline',
      schema: z.object({ headline: z.string() }),
    });
    expect(result).toEqual({ headline: 'Sparkling pools' });
  });

  it('structured() repairs once when the first response fails schema validation, feeding back the errors', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(completion('{"headline":123}'))) // wrong type
      .mockResolvedValueOnce(jsonResponse(completion('{"headline":"Fixed headline"}')));

    const result = await provider().structured({
      purpose: 'utility',
      messages: [{ role: 'user', content: 'give me a headline' }],
      schemaName: 'headline',
      schema: z.object({ headline: z.string() }),
    });
    expect(result).toEqual({ headline: 'Fixed headline' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('structured() falls back to a forced tool call when response_format itself errors', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'response_format not supported' } }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: '1',
          object: 'chat.completion',
          created: 0,
          model: 'test/utility-model',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'headline', arguments: '{"headline":"Via tool"}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
      );

    const result = await provider().structured({
      purpose: 'utility',
      messages: [{ role: 'user', content: 'give me a headline' }],
      schemaName: 'headline',
      schema: z.object({ headline: z.string() }),
    });
    expect(result).toEqual({ headline: 'Via tool' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
