import type { AgentUIMessage, DetailsFormData } from '@repo/shared/agent';
import { describe, expect, it } from 'vitest';
import { openAsk } from './AskDock';
import { detailsQuestions } from './DetailsDock';

const request: Omit<DetailsFormData, 'answer'> = {
  formId: 'contact-details',
  title: 'Your contact details',
  intro: null,
  fields: [{ key: 'phone', label: 'Phone number', type: 'phone', required: false }],
};

function assistant(details: { answer: 'saved' | 'skipped' | null }): AgentUIMessage {
  return {
    id: 'reply-1',
    role: 'assistant',
    parts: [{ type: 'data-details', id: 'details-1', data: { ...request, ...details } }],
  };
}

describe('openAsk (details)', () => {
  it('only opens an unanswered details request on the newest AI reply', () => {
    expect(openAsk([assistant({ answer: null })])).toMatchObject({
      kind: 'details',
      messageId: 'reply-1',
      details: { formId: 'contact-details' },
    });
    expect(openAsk([assistant({ answer: 'saved' })])).toBeNull();
    expect(
      openAsk([assistant({ answer: null }), { id: 'owner-1', role: 'user', parts: [] }]),
    ).toBeNull();
  });

  it('turns a details request into individual text questions instead of a form', () => {
    expect(detailsQuestions({ ...request, answer: null })).toEqual([
      {
        question: 'Phone number (optional)',
        options: [],
        allowFreeText: true,
        multiSelect: false,
        planner: false,
      },
    ]);
  });
});
