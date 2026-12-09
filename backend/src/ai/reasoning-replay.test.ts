import type { LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { replaysReasoning, withoutPastReasoning } from './reasoning-replay';

const details = {
  openrouter: { reasoning_details: [{ type: 'reasoning.text', text: 'long thought' }] },
};

const call: LanguageModelV4CallOptions = {
  prompt: [
    { role: 'system', content: 'rules' },
    { role: 'user', content: [{ type: 'text', text: 'build me an app' }] },
    {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'long thought', providerOptions: details },
        { type: 'text', text: 'Here it comes.' },
        {
          type: 'tool-call',
          toolCallId: 'c1',
          toolName: 'write_files',
          input: { files: [] },
          providerOptions: details,
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'c1',
          toolName: 'write_files',
          output: { type: 'json', value: { ok: true } },
        },
      ],
    },
  ],
};

describe('withoutPastReasoning (J3)', () => {
  it('drops reasoning parts and reasoning_details, keeping text, tool calls and results', () => {
    const sent = withoutPastReasoning(call);
    const assistant = sent.prompt[2]!;
    if (assistant.role !== 'assistant') throw new Error('expected the assistant turn');
    expect(JSON.stringify(sent.prompt)).not.toContain('long thought');
    expect(assistant.content.map((part) => part.type)).toEqual(['text', 'tool-call']);
    expect(sent.prompt[3]).toBe(call.prompt[3]);
  });

  it('sends the same prefix every step, so the prompt cache holds', () => {
    const first = withoutPastReasoning(call);
    const next = withoutPastReasoning({
      prompt: [
        ...call.prompt,
        {
          role: 'assistant',
          content: [{ type: 'reasoning', text: 'more', providerOptions: details }],
        },
      ],
    });
    expect(JSON.stringify(next.prompt.slice(0, 4))).toBe(JSON.stringify(first.prompt));
  });

  it('leaves a prompt without reasoning untouched', () => {
    const plain: LanguageModelV4CallOptions = { prompt: [call.prompt[0]!, call.prompt[1]!] };
    expect(withoutPastReasoning(plain)).toBe(plain);
  });

  it('keeps signed reasoning for the models that need it', () => {
    expect(replaysReasoning('anthropic/claude-sonnet-5.5')).toBe(true);
    expect(replaysReasoning('google/gemini-3.8-flash')).toBe(true);
    expect(replaysReasoning('z-ai/glm-5.3')).toBe(false);
  });
});
