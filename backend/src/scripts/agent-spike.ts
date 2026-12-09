/* eslint-disable no-console */
/**
 * A0: proves the AI SDK assumptions the agent harness relies on, against the active provider's real model from
 * `.env.<APP_ENV>`. Run with `pnpm build && node --env-file=.env.dev dist/scripts/agent-spike.js`.
 */
import { isStepCount, streamText, tool, toUIMessageStream, type ModelMessage } from 'ai';
import { z } from 'zod';
import { UpdateSectionInputSchema } from '@repo/shared/tools';
import { AI_PROVIDER } from '../ai/providers/active';

async function main(): Promise<void> {
  const models = AI_PROVIDER.languageModels(process.env.AI_API_KEY ?? '');
  const chatModel = process.env.AI_MODEL_CHAT;
  if (!chatModel) throw new Error('AI_MODEL_CHAT is required: set it in the env file.');
  const model = models(chatModel);

  const headline = { value: 'Quality Pool Care' };
  const tools = {
    get_headline: tool({
      description: 'Read the current hero headline.',
      inputSchema: z.object({}),
      execute: () => ({ ok: true, headline: headline.value }),
    }),
    set_headline: tool({
      description: 'Change the hero headline.',
      inputSchema: z.object({ text: z.string().max(60), reason: z.string() }),
      execute: ({ text }) => {
        headline.value = text;
        return { ok: true, summary: `Changed headline to "${text}"` };
      },
    }),
    // A0.6: a shared zod v4 schema is accepted as-is.
    update_section: tool({
      description: 'Unused here; only proves the shared schema converts.',
      inputSchema: UpdateSectionInputSchema,
      execute: () => ({ ok: true }),
    }),
  };

  let prepareCalls = 0;
  const result = streamText({
    model,
    instructions: [
      {
        role: 'system',
        content: 'You edit a website headline with tools. Be brief.',
      },
    ],
    messages: [
      {
        role: 'user',
        content: 'Read the headline, then make it more summery. Then tell me what you did.',
      },
    ],
    tools,
    maxOutputTokens: 1024,
    stopWhen: isStepCount(5),
    prepareStep: ({ messages, stepNumber }) => {
      prepareCalls += 1;
      // A0.7: steering injection, appending a user message between steps.
      if (stepNumber === 1) {
        const injected: ModelMessage[] = [
          ...messages,
          {
            role: 'user',
            content: '(The owner added while you were working:) mention the word "sunshine".',
          },
        ];
        return { messages: injected };
      }
      return undefined;
    },
    onStepFinish: (step) => {
      console.log(
        `step: finish=${step.finishReason} tools=${step.toolCalls.map((call) => call.toolName).join(',')} usage=${JSON.stringify(step.usage)} meta=${JSON.stringify(step.providerMetadata)}`,
      );
    },
  });

  const chunkTypes = new Set<string>();
  for await (const chunk of toUIMessageStream({ stream: result.stream, tools })) {
    chunkTypes.add(chunk.type);
  }
  console.log('ui chunk types:', [...chunkTypes].join(' '));
  console.log('prepareStep calls:', prepareCalls, 'final headline:', headline.value);
  console.log('final text:', await result.text);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
