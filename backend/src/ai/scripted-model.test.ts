import { streamText } from 'ai';
import { describe, expect, it } from 'vitest';
import { scriptedModel } from './scripted-model';

async function firstStep(text: string) {
  const result = streamText({
    model: scriptedModel('chat').model,
    prompt: text,
  });
  return { toolCalls: await result.toolCalls, text: await result.text };
}

describe('scriptedModel (F13.5.7)', () => {
  it('calls the tool a change request needs', async () => {
    const { toolCalls } = await firstStep('Make the colours green');
    expect(toolCalls.map((call) => call.toolName)).toEqual(['update_theme']);
  });

  it('answers in words when no rule matches', async () => {
    const { toolCalls, text } = await firstStep('hello');
    expect(toolCalls).toHaveLength(0);
    expect(text).toContain('Happy to help');
  });
});
