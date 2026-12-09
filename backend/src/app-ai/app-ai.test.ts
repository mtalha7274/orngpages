import { AppAiSchema, aiTaskCalls, parseImageDataUrl } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { toMessages } from './app-ai-openai.controller';
import { taskMessages } from './app-ai-site.controller';
import { AppAiError } from './app-ai.errors';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('AI-KEYS-PLAN: app/ai.json', () => {
  const ai = AppAiSchema.parse({
    version: 1,
    tasks: {
      describePhoto: {
        instructions: 'Describe the item in the photo for a shop listing.',
        input: { image: true, text: { maxChars: 20 } },
        output: { fields: { title: 'string', tags: 'string[]' } },
      },
    },
  });
  const task = ai.tasks.describePhoto!;

  it('defaults access to everyone and output to text', () => {
    const parsed = AppAiSchema.parse({
      version: 1,
      tasks: { summarize: { instructions: 'Summarise.', input: { text: { maxChars: 100 } } } },
    });
    expect(parsed.tasks.summarize).toMatchObject({ access: 'everyone', output: 'text' });
  });

  it('refuses a task with no input', () => {
    expect(
      AppAiSchema.safeParse({ version: 1, tasks: { x: { instructions: 'Hi', input: {} } } })
        .success,
    ).toBe(false);
  });

  it('finds useAI calls in code', () => {
    expect(aiTaskCalls(`useAI('describePhoto'); useAI<{a:string}>("grade")`)).toEqual([
      'describePhoto',
      'grade',
    ]);
  });

  it('reads photo data URLs and refuses other types', () => {
    expect(parseImageDataUrl(PNG)).toMatchObject({ type: 'image/png' });
    expect(parseImageDataUrl('data:text/html;base64,PGgxPg==')).toBeNull();
  });

  it('builds the messages: preamble and instructions first, the visitor as data', () => {
    const messages = taskMessages('describePhoto', task, { text: 'blue mug', image: PNG }, 1000);
    expect(messages[0]!.content).toContain('Describe the item');
    expect(messages.at(-1)!.content).toEqual([
      { type: 'text', text: 'blue mug' },
      { type: 'image', url: PNG },
    ]);
  });

  it('refuses inputs the task does not declare, and text over its limit', () => {
    expect(() => taskMessages('describePhoto', task, { history: [] }, 1000)).toThrow(AppAiError);
    expect(() => taskMessages('describePhoto', task, { text: 'x'.repeat(21) }, 1000)).toThrow(
      'under 20',
    );
    expect(() => taskMessages('describePhoto', task, {}, 1000)).toThrow(AppAiError);
  });
});

describe('AI-KEYS-PLAN AK4.2: OpenAI-compatible messages', () => {
  it('maps text and image parts, developer as system', () => {
    const messages = toMessages(
      {
        messages: [
          { role: 'developer', content: 'Be brief.' },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'What is this?' },
              { type: 'image_url', image_url: { url: PNG } },
            ],
          },
        ],
      },
      1000,
    );
    expect(messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
    expect(messages[1]!.content).toEqual([
      { type: 'text', text: 'What is this?' },
      { type: 'image', url: PNG },
    ]);
  });

  it('refuses tools, other models and http images', () => {
    const user = { role: 'user' as const, content: 'Hi' };
    expect(() => toMessages({ messages: [user], tools: [] }, 1000)).toThrow('tools');
    expect(() => toMessages({ messages: [user], model: 'gpt-5' }, 1000)).toThrow('Unknown model');
    expect(() =>
      toMessages(
        {
          messages: [
            { role: 'user', content: [{ type: 'image_url', image_url: 'http://10.0.0.1/a.png' }] },
          ],
        },
        1000,
      ),
    ).toThrow('https');
  });
});
