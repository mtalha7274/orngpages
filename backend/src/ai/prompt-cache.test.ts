import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { generateText, type ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { cachesOnlyMarked, markInstructions, markLastMessage } from './prompt-cache';

/** The request OpenRouter would get, captured instead of sent. */
async function requestBody(
  instructions: Parameters<typeof generateText>[0]['instructions'],
  messages: ModelMessage[],
) {
  let body = '';
  const provider = createOpenRouter({
    apiKey: 'test',
    fetch: (_url, init) => {
      body = typeof init?.body === 'string' ? init.body : '';
      return Promise.resolve(new Response('{}', { status: 500 }));
    },
  });
  await generateText({
    model: provider('anthropic/claude-haiku-5.5'),
    instructions,
    messages,
    maxRetries: 0,
  }).catch(() => undefined);
  return JSON.parse(body) as { messages: { role: string; content: unknown }[] };
}

const count = (value: unknown) => JSON.stringify(value).split('"cache_control"').length - 1;

describe('prompt cache marks', () => {
  it('only marks Anthropic models', () => {
    expect(cachesOnlyMarked('anthropic/claude-haiku-5.5')).toBe(true);
    expect(cachesOnlyMarked('z-ai/glm-5.3')).toBe(false);
  });

  it('reach OpenRouter on the stable instructions and the newest message only', async () => {
    const instructions = markInstructions(
      [
        { role: 'system', content: 'Lane prompt' },
        { role: 'system', content: 'Backend reference' },
        { role: 'system', content: '## Notes on this chat so far\nsummary' },
      ],
      (message) => !message.content.startsWith('## Notes'),
    );
    // A mark left on an older message by an earlier call is cleared.
    const older = markLastMessage([{ role: 'user', content: 'first' }])[0]!;
    const messages = markLastMessage([
      older,
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'second' },
    ]);
    const body = await requestBody(instructions, messages);
    const [lane, reference, notes] = body.messages.filter((m) => m.role === 'system');
    expect(count(lane)).toBe(0);
    expect(count(reference)).toBe(1);
    expect(count(notes)).toBe(0);
    const users = body.messages.filter((m) => m.role === 'user');
    expect(count(users[0])).toBe(0);
    expect(count(users.at(-1))).toBe(1);
    expect(count(body)).toBe(2);
  });
});
