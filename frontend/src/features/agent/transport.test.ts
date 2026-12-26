import type { UIMessageChunk } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatTransport } from './transport';

const sse = (...blocks: string[]) =>
  new Response(blocks.map((block) => `${block}\n\n`).join(''), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-orngpages-run-id': 'run-1' },
  });
const delta = (id: number, text: string) =>
  `id: run-1:${id}-0\ndata: ${JSON.stringify({ type: 'text-delta', id: 't', delta: text })}`;
const DONE = 'data: [DONE]';

/** Follows a run whose server gives these answers, one per request (the last one for every request after it). */
async function follow(answers: (() => Response)[]) {
  const requests: { at: number; lastEventId: string | null }[] = [];
  const fetcher = vi.fn<typeof fetch>((_url, init) => {
    requests.push({ at: Date.now(), lastEventId: new Headers(init?.headers).get('Last-Event-ID') });
    const answer = answers[Math.min(requests.length, answers.length) - 1]!;
    return Promise.resolve(answer());
  });
  vi.stubGlobal('fetch', fetcher);
  const stream = await new AgentChatTransport('p', 's').reconnectToStream({});
  const chunks: UIMessageChunk[] = [];
  let ended: 'open' | 'closed' | 'error' = 'open';
  const reader = stream!.getReader();
  void (async () => {
    while (true) {
      // eslint-disable-next-line no-await-in-loop -- reading a stream is sequential by nature
      const { done, value } = await reader.read();
      if (done) return;
      chunks.push(value);
    }
  })().then(
    () => (ended = 'closed'),
    () => (ended = 'error'),
  );
  return {
    requests,
    text: () => chunks.map((chunk) => (chunk.type === 'text-delta' ? chunk.delta : '')).join(''),
    ended: () => ended,
  };
}

describe('AgentChatTransport reconnecting to a run', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([429, 502])(
    'backs off and gives up when the server keeps answering %i',
    async (status) => {
      const run = await follow([
        () => sse(delta(1, 'Hi')),
        () => new Response('{"error":"busy"}', { status }),
      ]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(run.requests.length).toBeLessThanOrEqual(3);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(run.ended()).toBe('error');
      expect(run.requests.length).toBeLessThanOrEqual(8);
      expect(run.text()).toBe('Hi');
    },
  );

  it('stops at once when the chat is no longer theirs to see', async () => {
    const run = await follow([
      () => sse(delta(1, 'Hi')),
      () => new Response('{}', { status: 403 }),
    ]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(run.requests).toHaveLength(2);
    expect(run.ended()).toBe('error');
  });

  it('waits before each reconnect when the server keeps closing the stream', async () => {
    const run = await follow([() => sse(': ping')]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run.requests.length).toBeLessThanOrEqual(3);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(run.ended()).toBe('error');
  });

  it('carries on where it stopped after a deploy, with nothing twice', async () => {
    const run = await follow([
      () => sse(delta(1, 'Hel')),
      () => new Response(null, { status: 502 }),
      () => sse(delta(2, 'lo'), DONE),
    ]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run.ended()).toBe('closed');
    expect(run.text()).toBe('Hello');
    expect(run.requests.map((request) => request.lastEventId)).toEqual([
      null,
      'run-1:1-0',
      'run-1:1-0',
    ]);
  });
});
