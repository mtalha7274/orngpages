import type { AgentUIMessage, SubmitMessageRequest } from '@repo/shared/agent';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';
import { unansweredMessage, withServerMessages } from './unsent';
import { useAgentChat } from './use-agent-chat';

type Status = NonNullable<AgentUIMessage['metadata']>['status'];

const message = (
  id: string,
  role: 'user' | 'assistant',
  minute: number,
  status: Status = 'complete',
): AgentUIMessage => ({
  id,
  role,
  parts: [{ type: 'text', text: id }],
  metadata: {
    createdAt: `2026-12-26T10:${String(minute).padStart(2, '0')}:00.000Z`,
    runId: null,
    status,
    sectionRefs: [],
    attachmentAssetIds: [],
    textFiles: [],
    optionId: null,
  },
});

/** A chat on a scripted server: what it stores, what it was sent, and how it answers the next submits. */
function scriptedChat(sessionId: string, stored: AgentUIMessage[] = []) {
  const sent: SubmitMessageRequest[] = [];
  const answers: (() => Response)[] = [];
  const streams: (() => Response)[] = [];
  let opened = 0;
  const base = `*/projects/p/sessions/${sessionId}`;
  server.use(
    http.get(`${base}/messages`, () => HttpResponse.json({ items: stored, nextCursor: null })),
    http.get(`${base}/stream`, () => {
      opened += 1;
      return streams.shift()?.() ?? new HttpResponse(null, { status: 204 });
    }),
    http.post(`${base}/messages`, async ({ request }) => {
      sent.push((await request.json()) as SubmitMessageRequest);
      return (
        answers.shift()?.() ??
        HttpResponse.json({ runId: 'run-1', disposition: 'started', queuePosition: null })
      );
    }),
  );
  const client = createTestQueryClient();
  const hook = renderHook(() => useAgentChat('p', sessionId), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  /** The chat is loaded and has looked for a run already going. */
  const ready = () =>
    waitFor(() => {
      expect(hook.result.current.isReady).toBe(true);
      expect(opened).toBe(1);
      expect(hook.result.current.status).toBe('ready');
    });
  return { hook, ready, sent, answers, streams, stored };
}

const refused = () =>
  HttpResponse.json({ error: { code: 'INTERNAL', message: 'No' } }, { status: 500 });
const replies = (text: string) => () =>
  new Response(
    [
      { type: 'start', messageId: 'run-1' },
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: text },
      { type: 'text-end', id: 't' },
      { type: 'finish' },
    ]
      .map((chunk, index) => `id: run-1:${index}\ndata: ${JSON.stringify(chunk)}\n\n`)
      .concat('data: [DONE]\n\n')
      .join(''),
    { headers: { 'Content-Type': 'text/event-stream', 'x-orngpages-run-id': 'run-1' } },
  );

describe('a message that did not go through', () => {
  it('is sent again as it was, under the same id, with its pictures and picked sections', async () => {
    const { hook, ready, sent, answers, streams } = scriptedChat('resend');
    await ready();
    answers.push(refused);
    await act(async () => {
      await hook.result.current
        .send({
          text: 'Use this photo here',
          attachments: [
            { id: 'asset-1', url: 'https://img.test/a.png', mimeType: 'image/png', name: 'a.png' },
          ],
          sectionRefs: [{ sectionId: 'hero', label: 'Hero' }],
        })
        .catch(() => undefined);
    });
    const failed = hook.result.current.messages.at(-1)!;
    expect(failed.metadata?.status).toBe('failed');

    streams.push(replies('Done.'));
    await act(async () => {
      await hook.result.current.resend(failed.id);
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(hook.result.current.messages.map((entry) => entry.role)).toEqual(['user', 'assistant']);
    // Pressed again: nothing left to send.
    await act(async () => {
      await hook.result.current.resend(failed.id);
    });
    expect(sent).toHaveLength(2);
  });
});

describe('Try again after a reply broke off', () => {
  it('reads the chat again and sends nothing when the reply had finished', async () => {
    const { hook, ready, sent, streams, stored } = scriptedChat('finished');
    await ready();
    streams.push(() => new HttpResponse(null, { status: 502 }));
    await act(async () => {
      await hook.result.current.send({ text: 'Make it blue' });
    });
    expect(hook.result.current.status).toBe('error');
    stored.push(
      { ...message(sent[0]!.message.id, 'user', 1) },
      { ...message('run-1', 'assistant', 2) },
    );
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(sent).toHaveLength(1);
    expect(hook.result.current.messages.map((entry) => entry.role)).toEqual(['user', 'assistant']);
  });

  it('sends the whole message again when its reply failed', async () => {
    const asked = message('ask', 'user', 1);
    asked.parts.push({ type: 'file', url: 'https://img.test/a.png', mediaType: 'image/png' });
    asked.metadata = { ...asked.metadata!, attachmentAssetIds: ['asset-1'], optionId: 'make-real' };
    const { hook, ready, sent } = scriptedChat('failed', [
      asked,
      message('run-0', 'assistant', 2, 'failed'),
    ]);
    await ready();
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.message).toMatchObject({
      text: 'ask',
      attachmentAssetIds: ['asset-1'],
      optionId: 'make-real',
    });
  });
});

describe('withServerMessages', () => {
  it('keeps a message the server does not have in its place, and drops what it has or removed', () => {
    const current = [
      message('old', 'user', 0),
      message('ask', 'user', 5),
      message('unsent', 'user', 6, 'failed'),
      message('gone', 'assistant', 7),
    ];
    const page = [message('ask', 'user', 5), message('later', 'user', 8)];
    const merged = withServerMessages(current, page, (id) => id === 'unsent');
    expect(merged.map((entry) => entry.id)).toEqual(['old', 'ask', 'unsent', 'later']);
  });
});

describe('unansweredMessage', () => {
  it('is the last message only when nothing answered it', () => {
    const ask = message('ask', 'user', 1);
    expect(unansweredMessage([ask])?.id).toBe('ask');
    expect(unansweredMessage([ask, message('r', 'assistant', 2, 'failed')])?.id).toBe('ask');
    expect(unansweredMessage([ask, message('r', 'assistant', 2)])).toBeNull();
    expect(unansweredMessage([ask, message('r', 'assistant', 2, 'stopped')])).toBeNull();
    const reply = message('r', 'assistant', 1);
    reply.parts.push({ type: 'data-steer', id: 'also', data: { messageId: 'also', text: 'also' } });
    expect(unansweredMessage([ask, reply, message('also', 'user', 2, 'steered')])).toBeNull();
  });
});
