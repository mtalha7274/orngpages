import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { withFirstChunkWatchdog } from './first-chunk-watchdog';

const TEXT: LanguageModelV4StreamPart[] = [
  { type: 'stream-start', warnings: [] },
  { type: 'reasoning-start', id: 'r' },
  { type: 'reasoning-delta', id: 'r', delta: 'thinking' },
  { type: 'reasoning-end', id: 'r' },
  { type: 'text-start', id: 't' },
  { type: 'text-delta', id: 't', delta: 'Hello' },
  { type: 'text-end', id: 't' },
];

/** A model whose first `silentCalls` calls send `stream-start` and then nothing until aborted. */
function fakeModel(silentCalls: number) {
  let calls = 0;
  const model = {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake-model',
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error('not used')),
    doStream: (options: LanguageModelV4CallOptions) => {
      calls += 1;
      const silent = calls <= silentCalls;
      return Promise.resolve({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            if (silent) {
              controller.enqueue(TEXT[0]!);
              options.abortSignal?.addEventListener('abort', () =>
                controller.error(new DOMException('aborted', 'AbortError')),
              );
              return;
            }
            for (const part of TEXT) {
              controller.enqueue(part);
            }
            controller.close();
          },
        }),
      });
    },
  } as unknown as LanguageModelV4;
  return { model, calls: () => calls };
}

async function read(model: LanguageModelV4): Promise<string[]> {
  const { stream } = await model.doStream({ prompt: [] });
  const types: string[] = [];
  for await (const part of stream) {
    types.push(part.type);
  }
  return types;
}

describe('withFirstChunkWatchdog (FOLLOW-THROUGH-PLAN T7.3)', () => {
  it('passes a live stream through whole', async () => {
    const fake = fakeModel(0);
    const types = await read(withFirstChunkWatchdog(fake.model, { timeoutMs: 50 }));
    expect(types).toEqual(TEXT.map((part) => part.type));
    expect(fake.calls()).toBe(1);
  });

  it('resends a call that stays silent, once', async () => {
    const fake = fakeModel(1);
    const types = await read(withFirstChunkWatchdog(fake.model, { timeoutMs: 50 }));
    expect(types).toContain('text-delta');
    expect(fake.calls()).toBe(2);
  });

  it("leaves the call alone when the turn can't afford a resend", async () => {
    const fake = fakeModel(1);
    const model = withFirstChunkWatchdog(fake.model, { timeoutMs: 50, canRetry: () => false });
    const { stream } = await model.doStream({ prompt: [] });
    const reader = stream.getReader();
    expect((await reader.read()).value?.type).toBe('stream-start');
    const next = await Promise.race([
      reader.read().then(() => 'chunk'),
      new Promise((resolve) => {
        setTimeout(() => resolve('still waiting'), 120);
      }),
    ]);
    expect(next).toBe('still waiting');
    expect(fake.calls()).toBe(1);
    await reader.cancel();
  });

  it("doesn't resend when the owner stopped the turn", async () => {
    const fake = fakeModel(1);
    const stop = new AbortController();
    const model = withFirstChunkWatchdog(fake.model, { timeoutMs: 200 });
    const pending = model.doStream({ prompt: [], abortSignal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    await expect(pending).rejects.toThrow('aborted');
    expect(fake.calls()).toBe(1);
  });
});
