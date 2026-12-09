import type {
  LlmCompleteResult,
  LlmFinishReason,
  LlmProvider,
  LlmRequest,
  LlmStreamChunk,
  LlmToolCall,
  StructuredRequest,
} from '../../src/ai/types';

const DEFAULT_USAGE = { inputTokens: 10, outputTokens: 10, cachedTokens: 0, costUsd: 0.0001 };

type ScriptedResponse =
  | { kind: 'text'; text: string }
  | { kind: 'tool-calls'; toolCalls: LlmToolCall[] }
  | { kind: 'chunks'; chunks: LlmStreamChunk[]; gate?: () => Promise<void> }
  | { kind: 'error'; error: Error };

/**
 * `FakeLlmProvider` (B1.8.5): replays scripted assistant responses instead of calling Grok, for
 * deterministic chat tests. Queue a response with `enqueueText`/`enqueueToolCalls`/`enqueueStructured` (or
 * `enqueueChunks` for raw control over streaming edge cases), then drive code that depends on `LlmProvider`
 * as usual — each call to `stream()`/`complete()`/`structured()` consumes the next queued entry in order.
 */
export class FakeLlmProvider implements LlmProvider {
  private readonly queue: ScriptedResponse[] = [];
  private readonly structuredQueue: unknown[] = [];
  readonly calls: LlmRequest[] = [];

  enqueueText(text: string): void {
    this.queue.push({ kind: 'text', text });
  }

  enqueueToolCalls(toolCalls: LlmToolCall[]): void {
    this.queue.push({ kind: 'tool-calls', toolCalls });
  }

  /** `gate`, if given, is awaited before each chunk yields — lets a test pause the stream at a known point
   * (e.g. to fire an abort request) without any real network latency to race against. */
  enqueueChunks(chunks: LlmStreamChunk[], gate?: () => Promise<void>): void {
    this.queue.push({ kind: 'chunks', chunks, gate });
  }

  enqueueError(error: Error): void {
    this.queue.push({ kind: 'error', error });
  }

  enqueueStructured(value: unknown): void {
    this.structuredQueue.push(value);
  }

  clear(): void {
    this.queue.length = 0;
    this.structuredQueue.length = 0;
    this.calls.length = 0;
  }

  async *stream(req: LlmRequest): AsyncIterable<LlmStreamChunk> {
    this.calls.push(req);
    const next = this.queue.shift();
    if (!next) {
      throw new Error(
        'FakeLlmProvider: no scripted response queued — call enqueueText/enqueueToolCalls/enqueueChunks first',
      );
    }
    if (next.kind === 'error') {
      throw next.error;
    }
    if (next.kind === 'chunks') {
      for (const chunk of next.chunks) {
        // eslint-disable-next-line no-await-in-loop -- the gate exists precisely to pause between chunks
        await next.gate?.();
        yield chunk;
      }
      return;
    }
    if (next.kind === 'text') {
      yield { type: 'text-delta', text: next.text };
      yield { type: 'usage', usage: DEFAULT_USAGE };
      yield { type: 'finish', reason: 'stop' };
      return;
    }
    for (const toolCall of next.toolCalls) {
      yield { type: 'tool-call-complete', toolCall };
    }
    yield { type: 'usage', usage: DEFAULT_USAGE };
    yield { type: 'finish', reason: 'tool_calls' };
  }

  async complete(req: LlmRequest): Promise<LlmCompleteResult> {
    let text = '';
    const toolCalls: LlmToolCall[] = [];
    let finishReason: LlmFinishReason = 'stop';
    let usage = DEFAULT_USAGE;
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

  async structured<T>(req: StructuredRequest<T>): Promise<T> {
    this.calls.push(req);
    if (this.structuredQueue.length === 0) {
      throw new Error(
        'FakeLlmProvider: no scripted structured response queued — call enqueueStructured first',
      );
    }
    return this.structuredQueue.shift() as T;
  }
}
