import { describe, expect, it } from 'vitest';
import { toOpenAiMessages, toOpenAiTools } from './convert';
import type { LlmMessage } from './types';

describe('toOpenAiMessages', () => {
  it('passes plain string content through unchanged', () => {
    const messages: LlmMessage[] = [{ role: 'user', content: 'hello' }];
    expect(toOpenAiMessages(messages)).toEqual([{ role: 'user', content: 'hello' }]);
  });

  it('converts multimodal content to text and image_url parts', () => {
    const messages: LlmMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look at this' },
          { type: 'image', url: 'https://example.test/a.webp' },
        ],
      },
    ];
    expect(toOpenAiMessages(messages)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look at this' },
          { type: 'image_url', image_url: { url: 'https://example.test/a.webp' } },
        ],
      },
    ]);
  });

  it('converts an assistant tool-call message to the OpenAI wire shape', () => {
    const messages: LlmMessage[] = [
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call_1', name: 'set_headline', arguments: { headline: 'Hi' } }],
      },
    ];
    expect(toOpenAiMessages(messages)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'set_headline', arguments: '{"headline":"Hi"}' },
          },
        ],
      },
    ]);
  });

  it('converts a tool-role message with its tool_call_id', () => {
    const messages: LlmMessage[] = [{ role: 'tool', content: 'ok', toolCallId: 'call_1' }];
    expect(toOpenAiMessages(messages)).toEqual([
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' },
    ]);
  });
});

describe('toOpenAiTools', () => {
  it('returns undefined for an empty or missing tool list', () => {
    expect(toOpenAiTools(undefined)).toBeUndefined();
    expect(toOpenAiTools([])).toBeUndefined();
  });

  it('maps tool defs to the OpenAI function-tool shape', () => {
    expect(
      toOpenAiTools([
        {
          name: 'set_headline',
          description: 'Sets the hero headline',
          parameters: { type: 'object' },
        },
      ]),
    ).toEqual([
      {
        type: 'function',
        function: {
          name: 'set_headline',
          description: 'Sets the hero headline',
          parameters: { type: 'object' },
        },
      },
    ]);
  });
});
