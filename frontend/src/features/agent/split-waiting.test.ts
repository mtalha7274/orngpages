import type { AgentUIMessage } from '@repo/shared/agent';
import { describe, expect, it } from 'vitest';
import { splitWaiting } from './use-agent-chat';

const user = (id: string, status: 'steered' | 'complete'): AgentUIMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text: id }],
  metadata: {
    createdAt: '2026-10-31T10:00:00.000Z',
    runId: null,
    status,
    sectionRefs: [],
    attachmentAssetIds: [],
    textFiles: [],
    optionId: null,
  },
});
const reply = (taken: string[]): AgentUIMessage => ({
  id: 'run-1',
  role: 'assistant',
  parts: taken.map((messageId) => ({
    type: 'data-steer' as const,
    id: messageId,
    data: { messageId, text: messageId },
  })),
});

describe('splitWaiting (messages added while the AI works)', () => {
  it('keeps one waiting above the box until the reply takes it in, then shows it only inside the reply', () => {
    const before = splitWaiting(
      [user('ask', 'complete'), user('also', 'steered'), reply([])],
      true,
    );
    expect(before.waiting.map((m) => m.id)).toEqual(['also']);
    expect(before.visible.map((m) => m.id)).toEqual(['ask', 'run-1']);

    const after = splitWaiting(
      [user('ask', 'complete'), user('also', 'steered'), reply(['also'])],
      true,
    );
    expect(after.waiting).toEqual([]);
    expect(after.visible.map((m) => m.id)).toEqual(['ask', 'run-1']);
  });

  it('shows an untaken one as an ordinary message once the AI is idle (older chats, a run that ended first)', () => {
    const idle = splitWaiting([user('also', 'steered'), reply([])], false);
    expect(idle.waiting).toEqual([]);
    expect(idle.visible.map((m) => m.id)).toEqual(['also', 'run-1']);
  });
});
