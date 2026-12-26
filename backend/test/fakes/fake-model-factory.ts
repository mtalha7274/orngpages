import type { LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { MockLanguageModelV3, convertArrayToReadableStream } from 'ai/test';
import type { ChatModelPurpose, ResolvedModel } from '../../src/ai/model.factory';

type Scripted =
  | { kind: 'text'; text: string; billedUsd?: number }
  | {
      kind: 'tool-calls';
      calls: { id?: string; name: string; arguments: Record<string, unknown> }[];
      billedUsd?: number;
      /** Streams each call's input this many characters at a time, as real models do. */
      typed?: number;
    }
  | { kind: 'error'; error: Error }
  /** Waits for `release()` before streaming `next` — lets a test act while a run is mid-step. */
  | { kind: 'gated'; gate: Promise<void>; next: Scripted };

const USAGE = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

/** `Promise.withResolvers()` (not in this project's TS lib yet). */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let callCounter = 0;

function typedInput(
  id: string,
  toolName: string,
  input: string,
  size: number,
): LanguageModelV3StreamPart[] {
  const pieces = input.match(new RegExp(`.{1,${size}}`, 'gs')) ?? [];
  return [
    { type: 'tool-input-start', id, toolName },
    ...pieces.map((delta): LanguageModelV3StreamPart => ({ type: 'tool-input-delta', id, delta })),
    { type: 'tool-input-end', id },
  ];
}

function partsFor(script: Scripted): LanguageModelV3StreamPart[] {
  if (script.kind === 'text') {
    return [
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: script.text },
      { type: 'text-end', id: 't1' },
      {
        type: 'finish',
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: USAGE,
        ...(script.billedUsd === undefined
          ? {}
          : { providerMetadata: { openrouter: { usage: { cost: script.billedUsd } } } }),
      },
    ];
  }
  if (script.kind === 'tool-calls') {
    return [
      { type: 'stream-start', warnings: [] },
      ...script.calls.flatMap((call): LanguageModelV3StreamPart[] => {
        const id = call.id ?? `call-${(callCounter += 1)}`;
        const input = JSON.stringify(call.arguments);
        return [
          ...(script.typed ? typedInput(id, call.name, input, script.typed) : []),
          { type: 'tool-call', toolCallId: id, toolName: call.name, input },
        ];
      }),
      {
        type: 'finish',
        finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
        usage: USAGE,
        ...(script.billedUsd === undefined
          ? {}
          : { providerMetadata: { openrouter: { usage: { cost: script.billedUsd } } } }),
      },
    ];
  }
  return [];
}

/**
 * Stands in for `ModelFactory` in integration tests (the AI SDK counterpart of `FakeLlmProvider`):
 * each chat model call streams the next scripted response. Utility calls (compaction summaries, chat titles)
 * return `utilityText` unless a test sets something else.
 */
export class FakeModelFactory {
  private readonly queue: Scripted[] = [];
  utilityText = 'Test chat';
  requirementsText = '[]';
  chatCalls = 0;
  readonly prompts: unknown[] = [];

  enqueueText(text: string): void {
    this.queue.push({ kind: 'text', text });
  }

  enqueueToolCalls(
    calls: { id?: string; name: string; arguments: Record<string, unknown> }[],
    billedUsd?: number,
  ): void {
    this.queue.push({ kind: 'tool-calls', calls, billedUsd });
  }

  enqueueError(error: Error): void {
    this.queue.push({ kind: 'error', error });
  }

  /** Returns `release`: the queued response only streams once it's called. */
  enqueueGated(next: Scripted): () => void {
    const { promise: gate, resolve: release } = deferred<void>();
    this.queue.push({ kind: 'gated', gate, next });
    return () => release(undefined);
  }

  clear(): void {
    this.queue.length = 0;
    this.prompts.length = 0;
    this.chatCalls = 0;
    this.utilityText = 'Test chat';
    this.requirementsText = '[]';
  }

  /** Like the real factory with AI_FAKE_MODEL: there's no fallback model. */
  createFallback(): ResolvedModel | null {
    return null;
  }

  create(purpose: ChatModelPurpose): ResolvedModel {
    const model =
      purpose === 'utility'
        ? new MockLanguageModelV3({
            doGenerate: (options) =>
              Promise.resolve({
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify(options.prompt).includes('describes a new project')
                      ? `{"name":"Test project","type":"business","description":"A test project.","requirements":${this.requirementsText}}`
                      : JSON.stringify(options.prompt).includes('Assess the owner')
                        ? this.requirementsText
                        : this.utilityText,
                  },
                ],
                finishReason: { unified: 'stop', raw: 'stop' },
                usage: USAGE,
                warnings: [],
              }),
          })
        : new MockLanguageModelV3({
            doStream: async (options) => {
              this.chatCalls += 1;
              this.prompts.push(options.prompt);
              let next = this.queue.shift();
              if (!next) {
                throw new Error('FakeModelFactory: no scripted response queued');
              }
              if (next.kind === 'gated') {
                const signal = options.abortSignal;
                await Promise.race([
                  next.gate,
                  new Promise<never>((_, reject) => {
                    const fail = () =>
                      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                    if (signal?.aborted) {
                      fail();
                    }
                    signal?.addEventListener('abort', fail, { once: true });
                  }),
                ]);
                next = next.next;
              }
              if (next.kind === 'error') {
                throw next.error;
              }
              return { stream: convertArrayToReadableStream(partsFor(next)) };
            },
          });
    return {
      model,
      modelId: purpose === 'utility' ? 'test/utility' : 'test/chat',
      maxOutputTokens: 1024,
      maxRetries: 0,
      providerOptions: undefined,
      supportsVision: true,
    };
  }
}
