import type { AgentUIMessage } from '@repo/shared/agent';
import { getMessages } from './api';

/**
 * Development only: the whole chat as Markdown, every part of every message (text, steps, tool calls with their
 * input and output, data parts, the models each turn called), to paste for analysis. Long values are cut.
 */

const MAX_TEXT = 4_000;
const MAX_VALUE = 1_500;

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… (+${text.length - max} chars)` : text;
}

function json(value: unknown, max = MAX_VALUE): string {
  if (value === undefined) {
    return '';
  }
  try {
    return cut(typeof value === 'string' ? value : JSON.stringify(value), max);
  } catch {
    return '(unreadable)';
  }
}

/** Every message of the chat, oldest first (the pages come newest first, each in order). */
async function allMessages(projectId: string, sessionId: string): Promise<AgentUIMessage[]> {
  const pages: AgentUIMessage[][] = [];
  let before: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    // eslint-disable-next-line no-await-in-loop -- each page needs the cursor of the one before
    const result = await getMessages(projectId, sessionId, before);
    pages.push(result.items);
    if (!result.nextCursor) {
      break;
    }
    before = result.nextCursor;
  }
  return pages.toReversed().flat();
}

function partLines(part: Record<string, unknown>): string[] {
  const type = String(part.type);
  if (type === 'step-start') {
    return [];
  }
  const text = typeof part.text === 'string' ? part.text : '';
  if (type === 'text') {
    return [cut(text, MAX_TEXT)];
  }
  if (type === 'reasoning') {
    return [`> reasoning: ${cut(text, MAX_VALUE)}`];
  }
  if (type.startsWith('tool-')) {
    const lines = [`- **tool ${type.slice(5)}** (${json(part.state, 40)})`];
    lines.push(`  - input: ${json(part.input)}`);
    if (part.output !== undefined) {
      lines.push(`  - output: ${json(part.output)}`);
    }
    if (part.errorText) {
      lines.push(`  - error: ${json(part.errorText)}`);
    }
    return lines;
  }
  if (type === 'data-step') {
    const data = (part.data ?? {}) as { label?: string; status?: string; summary?: string | null };
    return [
      `- step: ${data.label ?? ''} [${data.status ?? ''}]${data.summary ? ` ${data.summary}` : ''}`,
    ];
  }
  if (type.startsWith('data-')) {
    return [`- ${type}: ${json(part.data, 600)}`];
  }
  return [`- ${type}: ${json(part, 600)}`];
}

export async function chatTranscript(
  projectId: string,
  sessionId: string,
  title: string,
): Promise<string> {
  const messages = await allMessages(projectId, sessionId);
  const lines = [
    `# Chat: ${title}`,
    `project: ${projectId} · chat: ${sessionId} · ${messages.length} messages · copied ${new Date().toISOString()}`,
    '',
  ];
  for (const message of messages) {
    const metadata = (message.metadata ?? {}) as Record<string, unknown>;
    const { models, ...rest } = metadata;
    lines.push(`## ${message.role} · ${message.id}`);
    if (Object.keys(rest).length > 0) {
      lines.push(`metadata: ${json(rest, 800)}`);
    }
    if (Array.isArray(models) && models.length > 0) {
      lines.push(
        `models: ${models
          .map(
            (entry: { purpose?: string; model?: string; calls?: number }) =>
              `${entry.purpose}: ${entry.model}${(entry.calls ?? 1) > 1 ? ` ×${entry.calls}` : ''}`,
          )
          .join(' · ')}`,
      );
    }
    for (const part of message.parts as unknown as Record<string, unknown>[]) {
      lines.push(...partLines(part));
    }
    lines.push('');
  }
  return lines.join('\n');
}
