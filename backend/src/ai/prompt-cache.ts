import type { ModelMessage, SystemModelMessage } from 'ai';

/**
 * Prompt caching, the way Claude Code keeps long sessions cheap: the tools, system prompt and reference are written
 * to the provider's cache once, and every later call reads everything up to its last message from it (a tenth of
 * the price). Anthropic models cache only what is marked with `cache_control` (OpenRouter passes the mark through);
 * GLM, DeepSeek and the rest cache prefixes on their own, so they get no marks. Before this, every call of every
 * run paid for its whole prompt again (`cachedTokens` was 0 on every dev run, 2026-10-17).
 */
export function cachesOnlyMarked(modelId: string): boolean {
  return modelId.startsWith('anthropic/');
}

type WithOptions = { providerOptions?: Record<string, Record<string, unknown>> };

function marked<T extends WithOptions>(message: T): T {
  return {
    ...message,
    providerOptions: {
      ...message.providerOptions,
      openrouter: {
        ...message.providerOptions?.openrouter,
        cacheControl: { type: 'ephemeral' },
      },
    },
  };
}

/** The end of the instructions that stay the same all session (lane prompt, project, backend reference): the chat
 * summary after them changes when the chat is compacted, so it isn't part of the mark. */
export function markInstructions(
  instructions: SystemModelMessage[],
  isStable: (message: SystemModelMessage) => boolean,
): SystemModelMessage[] {
  const last = instructions.findLastIndex(isStable);
  return last < 0
    ? instructions
    : instructions.map((message, index) => (index === last ? marked(message) : message));
}

function unmarked<T extends WithOptions>(message: T): T {
  const cacheControl = message.providerOptions?.openrouter?.cacheControl;
  if (cacheControl === undefined) return message;
  const { cacheControl: _dropped, ...openrouter } = message.providerOptions!.openrouter!;
  return { ...message, providerOptions: { ...message.providerOptions, openrouter } };
}

/** The newest message, and only it: the next call reads everything up to here from the cache (Anthropic looks back
 * for the longest cached prefix by itself). Marks from earlier calls are cleared: a request takes at most four. */
export function markLastMessage(messages: ModelMessage[]): ModelMessage[] {
  if (messages.length === 0) return messages;
  return messages.map((message, index) =>
    index === messages.length - 1 ? marked(message) : unmarked(message),
  );
}
