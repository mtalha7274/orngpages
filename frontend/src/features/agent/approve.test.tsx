import type { AgentUIMessage, ApprovalData } from '@repo/shared/agent';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';
import { openAsk } from './components/AskDock';
import { useAgentChat } from './use-agent-chat';

const asking = (answer: ApprovalData['answer']): AgentUIMessage => ({
  id: 'run-1',
  role: 'assistant',
  parts: [
    {
      type: 'data-approval',
      id: 'call-1',
      data: {
        toolCallId: 'call-1',
        kind: 'publish',
        title: 'Ready to put your site live?',
        body: '',
        confirmLabel: 'Publish',
        cancelLabel: 'Not yet',
        answer,
      },
    },
  ],
  metadata: {
    createdAt: '2026-12-26T10:00:00.000Z',
    runId: 'run-1',
    status: 'complete',
    sectionRefs: [],
    attachmentAssetIds: [],
    textFiles: [],
    optionId: null,
  },
});

/** A chat waiting on a card, whose answer the server takes or refuses. */
async function waitingChat(sessionId: string, answer: () => Response) {
  const stored = { items: [asking(null)], nextCursor: null };
  server.use(
    http.get(`*/projects/p/sessions/${sessionId}/messages`, () => HttpResponse.json(stored)),
    http.get(
      `*/projects/p/sessions/${sessionId}/stream`,
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.post('*/projects/p/runs/run-1/approvals', answer),
  );
  const client = createTestQueryClient();
  const { result } = renderHook(() => useAgentChat('p', sessionId), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(openAsk(result.current.messages)?.kind).toBe('approval'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  return { result, stored };
}

const error = (status: number, code: string) => () =>
  HttpResponse.json({ error: { code, message: 'No' } }, { status });

describe('answering a confirmation card', () => {
  it('asks again when the answer did not go through', async () => {
    const { result } = await waitingChat('lost', error(500, 'INTERNAL'));
    await act(async () => {
      await expect(result.current.approve('run-1', 'call-1', true)).rejects.toThrow('No');
    });
    expect(openAsk(result.current.messages)?.kind).toBe('approval');
  });

  it('shows the answer the server already has', async () => {
    const { result, stored } = await waitingChat('answered', error(409, 'NO_PENDING_APPROVAL'));
    stored.items = [asking('approved')];
    await act(async () => {
      await result.current.approve('run-1', 'call-1', true);
    });
    expect(openAsk(result.current.messages)).toBeNull();
    expect(result.current.messages[0]?.parts[0]).toMatchObject({ data: { answer: 'approved' } });
  });
});
