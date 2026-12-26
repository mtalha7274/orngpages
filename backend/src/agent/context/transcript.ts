import type { AgentUIMessage } from '@repo/shared/agent';

const MAX_TEXT = 1_500;

function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

/** Plain-text rendering of a chat slice for the compaction model: what was said, and what changed. */
export function renderTranscript(messages: AgentUIMessage[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    const speaker = message.role === 'user' ? 'Owner' : 'Assistant';
    const texts: string[] = [];
    const changes: string[] = [];
    for (const part of message.parts) {
      if (part.type === 'text' && part.text.trim()) {
        texts.push(part.text.trim());
      } else if (part.type === 'data-step') {
        const step = part.data;
        if (step.status === 'done' && step.summary) {
          changes.push(
            `${step.summary}${step.changeSetId ? ` [${step.changeSetId}]` : ''}${step.undone ? ' (later undone)' : ''}`,
          );
        } else if (step.status === 'failed' && step.summary) {
          changes.push(`tried "${step.label}" but it failed: ${step.summary}`);
        }
      } else if (part.type === 'data-options') {
        texts.push(
          `(asked: ${part.data.question} Options: ${part.data.options.map((option) => option.label).join(' / ')})`,
        );
      } else if (part.type === 'data-backend') {
        texts.push(
          part.data.kind === 'connect'
            ? '(showed a button to connect Supabase)'
            : `(asked for a yes or no: ${part.data.title})`,
        );
      }
    }
    // CHAT-ATTACHMENTS-PLAN FA6.2: files are named, never summarised: their text stays readable with read_attachment.
    const files = message.role === 'user' ? (message.metadata?.textFiles ?? []) : [];
    if (files.length > 0) {
      texts.push(
        `(attached ${files.map((file) => `${file.name} as ${file.id}`).join(', ')}; still readable with read_attachment)`,
      );
    }
    if (texts.length > 0) {
      lines.push(`${speaker}: ${clip(texts.join('\n'))}`);
    }
    if (changes.length > 0) {
      lines.push(`  Changes: ${changes.join('; ')}`);
    }
  }
  return lines.join('\n');
}

/** Pulls the "New facts about the business" section out of a compaction summary; `null` when there are none. */
export function extractNewFacts(summary: string): string | null {
  const match = /##\s*New facts about the business\s*\n([\s\S]*?)(?=\n##\s|$)/i.exec(summary);
  const body = match?.[1]?.trim() ?? '';
  if (!body || /^none\.?$/i.test(body)) {
    return null;
  }
  return body;
}
