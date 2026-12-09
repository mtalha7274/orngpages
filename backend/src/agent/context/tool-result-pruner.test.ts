import type { ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { pruneToolResults } from './tool-result-pruner';

function toolTurn(index: number): ModelMessage[] {
  return [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', toolCallId: `c${index}`, toolName: 'get_section', input: {} }],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: `c${index}`,
          toolName: 'get_section',
          output: {
            type: 'json',
            value: { ok: true, summary: `Read section ${index}`, content: 'x'.repeat(500) },
          },
        },
      ],
    },
  ];
}

describe('pruneToolResults (A6.7)', () => {
  it('keeps the last 3 tool results intact and summarizes older ones', () => {
    const messages = Array.from({ length: 5 }, (_, index) => toolTurn(index)).flat();
    const pruned = pruneToolResults(messages);
    const outputs = pruned
      .filter((message) => message.role === 'tool')
      .map(
        (message) => (message.content[0] as { output: { type: string; value: unknown } }).output,
      );
    expect(outputs.slice(0, 2)).toEqual([
      { type: 'text', value: 'Read section 0' },
      { type: 'text', value: 'Read section 1' },
    ]);
    expect(outputs.slice(2).every((output) => output.type === 'json')).toBe(true);
  });

  it('never drops a tool call or result (pairs stay valid for the provider)', () => {
    const messages = Array.from({ length: 6 }, (_, index) => toolTurn(index)).flat();
    const pruned = pruneToolResults(messages, 1);
    expect(pruned).toHaveLength(messages.length);
    expect(pruned.map((message) => message.role)).toEqual(messages.map((message) => message.role));
  });
});
