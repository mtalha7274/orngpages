import type { AgentUIMessage } from '@repo/shared/agent';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { MessageList } from './MessageList';
import type { MessageActions } from './MessageView';

const message = (id: string, role: 'user' | 'assistant', text: string): AgentUIMessage => ({
  id,
  role,
  parts: [{ type: 'text', text }],
  metadata: {
    createdAt: '2026-12-26T10:00:00.000Z',
    runId: null,
    status: 'complete',
    sectionRefs: [],
    attachmentAssetIds: [],
    textFiles: [],
    optionId: null,
  },
});

const nothing = vi.fn<() => void>();
/** None is pressed here. */
const actions = {
  onUsePhoto: nothing,
  onSendText: nothing,
  onRedoComposer: nothing,
  onCancelQueued: nothing,
} as Partial<MessageActions> as MessageActions;

const list = (messages: AgentUIMessage[]) => (
  <MessageList
    messages={messages}
    status="streaming"
    hasOlderMessages
    isLoadingOlder={false}
    onLoadOlder={nothing}
    {...actions}
  />
);

describe('MessageList', () => {
  it('stays where the owner is reading while a reply grows, and when older messages come in', () => {
    const question = message('m1', 'user', 'Tell me about pools');
    const { rerender } = renderWithProviders(list([question, message('r1', 'assistant', 'Well')]));
    const log = screen.getByRole('log');
    // jsdom lays nothing out: the conversation's height is set by hand.
    let height = 1_000;
    Object.defineProperty(log, 'scrollHeight', { get: () => height });
    Object.defineProperty(log, 'clientHeight', { value: 300 });
    log.scrollTop = 200;
    fireEvent.scroll(log);
    rerender(list([question, message('r1', 'assistant', 'Well, pools')]));
    log.scrollTop = 200;

    height = 1_100;
    rerender(list([question, message('r1', 'assistant', 'Well, pools need care')]));
    expect(log.scrollTop).toBe(200);

    height = 1_600;
    rerender(
      list([
        message('m0', 'user', 'Hi'),
        question,
        message('r1', 'assistant', 'Well, pools need care'),
      ]),
    );
    expect(log.scrollTop).toBe(700);
  });
});
