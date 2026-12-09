import type { ModelMessage, ToolResultPart } from 'ai';

/** How many of the most recent tool results always stay verbatim. */
export const KEEP_RECENT_TOOL_RESULTS = 3;

function summarize(output: ToolResultPart['output']): string {
  if (output.type === 'json') {
    const value = (output.value ?? {}) as {
      ok?: boolean;
      summary?: string;
      error?: { message?: string };
    };
    if (value.ok && value.summary) {
      return value.summary;
    }
    if (value.ok === false && value.error?.message) {
      return `Failed: ${value.error.message}`;
    }
    return value.ok ? 'Done.' : '(result omitted)';
  }
  if (output.type === 'text') {
    const text = output.value;
    try {
      // AGENT-QUALITY-PLAN AQ1.2: a result is its JSON on the first line, then any long text under it.
      return summarize({ type: 'json', value: JSON.parse(text.split('\n')[0]!) as never });
    } catch {
      return text.length > 200 ? `${text.slice(0, 200)}… (trimmed)` : text;
    }
  }
  return '(result omitted)';
}

/**
 * A6.4 / §7.3.1: the cheapest context saving. Replaces every tool result except the last `keep` with its
 * one-line summary: the model almost never needs the full JSON of something it already acted on. Pure, and
 * only affects what the model sees; persisted messages keep their full results.
 */
export function pruneToolResults(
  messages: ModelMessage[],
  keep: number = KEEP_RECENT_TOOL_RESULTS,
): ModelMessage[] {
  const positions: [messageIndex: number, partIndex: number][] = [];
  messages.forEach((message, messageIndex) => {
    if (message.role !== 'tool') {
      return;
    }
    message.content.forEach((part, partIndex) => {
      if (part.type === 'tool-result') {
        positions.push([messageIndex, partIndex]);
      }
    });
  });
  const toPrune = new Set(
    positions.slice(0, Math.max(positions.length - keep, 0)).map(([m, p]) => `${m}:${p}`),
  );
  if (toPrune.size === 0) {
    return messages;
  }
  return messages.map((message, messageIndex) => {
    if (message.role !== 'tool') {
      return message;
    }
    return {
      ...message,
      content: message.content.map((part, partIndex) =>
        part.type === 'tool-result' && toPrune.has(`${messageIndex}:${partIndex}`)
          ? { ...part, output: { type: 'text' as const, value: summarize(part.output) } }
          : part,
      ),
    };
  });
}
