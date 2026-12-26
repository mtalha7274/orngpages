import { convertArrayToReadableStream, MockLanguageModelV3 } from 'ai/test';
import type { LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AgentTool } from '../../../chat/tools/agent-tool.interface';
import { emptyRunToolState, toAiSdkTools, type ToolRunEnv } from '../../tools/ai-sdk-adapter';
import { RunStreamer, STEP_IDLE_MS } from './stream';

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const nothing = () => Promise.resolve();

/** One pass over a model that calls `slow` once and then says "Imported.", with the slow tool taking `toolMs`. */
function pass(toolMs: number, silentMs = 0) {
  const slow: AgentTool = {
    name: 'slow',
    description: 'Takes its time',
    input: z.object({}),
    kind: 'mutate',
    label: () => 'Importing…',
    execute: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), toolMs)),
  };
  let calls = 0;
  const model = new MockLanguageModelV3({
    doStream: async ({ abortSignal }) => {
      calls += 1;
      if (calls === 2) {
        await new Promise<void>((resolve, reject) => {
          setTimeout(resolve, silentMs);
          abortSignal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return {
        stream: convertArrayToReadableStream<LanguageModelV3StreamPart>(
          calls === 1
            ? [
                { type: 'stream-start', warnings: [] },
                { type: 'tool-call', toolCallId: 'c1', toolName: 'slow', input: '{}' },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                  usage: USAGE,
                },
              ]
            : [
                { type: 'stream-start', warnings: [] },
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: 'Imported.' },
                { type: 'text-end', id: 't' },
                { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: USAGE },
              ],
        ),
      };
    },
  });
  const state = emptyRunToolState();
  state.maxSteps = 5;
  state.maxCallsPerStep = 10;
  state.budgetUsd = 10;
  state.deadline = Date.now() + 20 * 60_000;
  const env: ToolRunEnv = {
    context: { project: { id: 'p', intakeAnswers: {} }, user: { id: 'u' } } as never,
    writer: {
      write: vi.fn<() => void>(),
      merge: (stream) => void stream.pipeTo(new WritableStream()).catch(() => undefined),
      onError: undefined,
    },
    state,
    assistantMessageId: 'r',
    explicitPublishIntent: false,
    liveUrl: null,
    preApproved: new Set(),
    onMutation: vi.fn<ToolRunEnv['onMutation']>(),
  };
  const streamer = new RunStreamer(
    {} as never,
    { drain: () => Promise.resolve([]) } as never,
    {} as never,
    { record: nothing } as never,
    {} as never,
  );
  const done = streamer.stream({
    run: { id: 'r', queuedAt: new Date() } as never,
    session: { id: 's' } as never,
    resolved: { model, modelId: 'test/chat', maxOutputTokens: 100, maxRetries: 0 } as never,
    built: { instructions: [], messages: [{ role: 'user', content: 'Import it' }] } as never,
    tools: toAiSdkTools([slow], env),
    env,
    thresholds: { budget: 1_000_000 } as never,
    writer: env.writer,
    signal: new AbortController().signal,
  });
  return { done, state };
}

describe('the silence limit of a model call (Q1.2)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets a tool work longer than the model may stay silent', async () => {
    const { done, state } = pass(2.5 * STEP_IDLE_MS);
    await vi.advanceTimersByTimeAsync(3 * STEP_IDLE_MS);
    await expect(done).resolves.toMatchObject({ text: 'Imported.', error: null });
    expect(state.cutOff).toBeNull();
  });

  it('still cuts off a model that says nothing', async () => {
    const { done, state } = pass(10, 5 * STEP_IDLE_MS);
    await vi.advanceTimersByTimeAsync(2 * STEP_IDLE_MS);
    await done;
    expect(state.cutOff).toBe('step_time');
  });
});
