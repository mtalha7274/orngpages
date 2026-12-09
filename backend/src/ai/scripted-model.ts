import type { LanguageModelV3Prompt, LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { convertArrayToReadableStream, MockLanguageModelV3 } from 'ai/test';
import type { ChatModelPurpose, ResolvedModel } from './model.factory';

/**
 * `AI_FAKE_MODEL=true` (F13.5.7, dev/E2E only): a rule-based stand-in for the chat model, so the Playwright
 * suite drives the real app end to end without paying for (or waiting on) a real model. It looks at the
 * owner's latest message and calls one tool, then answers with the tool's outcome.
 */

const USAGE = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

interface Rule {
  match: RegExp;
  tool: string;
  input: Record<string, unknown>;
}

const RULES: Rule[] = [
  { match: /\b(publish|go live)\b/i, tool: 'publish_site', input: {} },
  {
    match: /\b(colou?rs?|design|theme|green)\b/i,
    tool: 'update_theme',
    input: {
      theme: { colors: { primary: '#166534', accent: '#15803d' } },
      reason: 'A fresh green look',
    },
  },
];

/** The owner's words: the context builder puts the site state first and their message last. */
function lastUserText(prompt: LanguageModelV3Prompt): string {
  const message = prompt.findLast((entry) => entry.role === 'user');
  if (!message || message.role !== 'user') {
    return '';
  }
  const text = message.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n\n');
  return text.split('\n\n').at(-1) ?? '';
}

function textParts(text: string): LanguageModelV3StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: text },
    { type: 'text-end', id: 't1' },
    { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: USAGE },
  ];
}

function respond(prompt: LanguageModelV3Prompt): LanguageModelV3StreamPart[] {
  const last = prompt.at(-1);
  if (last?.role === 'tool') {
    const output = last.content.find((part) => part.type === 'tool-result')?.output;
    const raw = output && 'value' in output ? output.value : '';
    const value = typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (value.includes('APPROVAL_REQUIRED')) {
      return textParts('Ready when you are. Confirm on the card above.');
    }
    return textParts(value.includes('"ok":false') ? "That didn't work, sorry." : 'Done!');
  }
  const text = lastUserText(prompt);
  const rule = RULES.find((entry) => entry.match.test(text));
  if (!rule) {
    return textParts('Happy to help. Tell me what to change and I will do it.');
  }
  return [
    { type: 'stream-start', warnings: [] },
    {
      type: 'tool-call',
      toolCallId: `call-${Date.now().toString(36)}`,
      toolName: rule.tool,
      input: JSON.stringify(rule.input),
    },
    { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: USAGE },
  ];
}

export function scriptedModel(purpose: ChatModelPurpose): ResolvedModel {
  const model =
    purpose === 'utility'
      ? new MockLanguageModelV3({
          doGenerate: () =>
            Promise.resolve({
              content: [{ type: 'text', text: 'Website chat' }],
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: USAGE,
              warnings: [],
            }),
        })
      : new MockLanguageModelV3({
          doStream: (options) =>
            Promise.resolve({ stream: convertArrayToReadableStream(respond(options.prompt)) }),
        });
  return {
    model,
    modelId: 'scripted/e2e',
    maxOutputTokens: 1024,
    maxRetries: 0,
    providerOptions: undefined,
    supportsVision: false,
  };
}
