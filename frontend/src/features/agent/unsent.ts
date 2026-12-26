import type { AgentUIMessage, SubmitMessageRequest, TextFileUpload } from '@repo/shared/agent';
import type { SendInput } from './use-agent-chat';

/**
 * Messages the server hasn't confirmed yet, by id, with the exact request. A failed one is sent again as it was, under
 * the same message id: the server answers a message it already has instead of running it twice, so it's safe even when
 * only the answer was lost. In memory: a reload shows what the server has.
 */
const unsent = new Map<string, SubmitMessageRequest>();

export const unsentMessages = {
  keep: (request: SubmitMessageRequest) => void unsent.set(request.message.id, request),
  get: (messageId: string) => unsent.get(messageId),
  sent: (messageId: string) => void unsent.delete(messageId),
};

const createdAt = (message: AgentUIMessage) => message.metadata?.createdAt ?? '';

/** The chat as the server has it now, plus the older pages already loaded and the messages it doesn't have (yet). */
export function withServerMessages(
  current: AgentUIMessage[],
  page: AgentUIMessage[],
  isUnsent: (messageId: string) => boolean = (id) => unsent.has(id),
): AgentUIMessage[] {
  const known = new Set(page.map((message) => message.id));
  const oldestNew = page[0] ? createdAt(page[0]) : '';
  const local = current.filter((message) => !known.has(message.id));
  const merged = [
    ...local.filter((message) => !isUnsent(message.id) && createdAt(message) < oldestNew),
    ...page,
  ];
  for (const message of local.filter((entry) => isUnsent(entry.id))) {
    const next = merged.findIndex((entry) => createdAt(entry) > createdAt(message));
    merged.splice(next === -1 ? merged.length : next, 0, message);
  }
  return merged;
}

/**
 * The owner's last message when nothing answers it: its reply failed, or it has none. Null when it was answered. Read
 * on the server's copy of the chat with no run going, so asking for it again never repeats work that's under way.
 */
export function unansweredMessage(messages: AgentUIMessage[]): AgentUIMessage | null {
  const index = messages.findLastIndex((message) => message.role === 'user');
  const message = messages[index];
  if (!message || message.metadata?.status === 'cancelled') {
    return null;
  }
  // One added while the AI worked is answered inside the reply that took it in, above it.
  const reply = messages.findLast(
    (entry, at) =>
      entry.role === 'assistant' &&
      (at > index ||
        entry.parts.some(
          (part) => part.type === 'data-steer' && part.data.messageId === message.id,
        )),
  );
  const status = reply?.metadata?.status;
  return !reply || status === 'failed' || status === 'streaming' ? message : null;
}

/** Everything a message was sent with (images, picked sections, the button's id, files), to send it again. */
export async function sendInputOf(
  message: AgentUIMessage,
  readFile: (fileId: string) => Promise<{ text: string }>,
): Promise<SendInput> {
  const { metadata } = message;
  const images = message.parts.flatMap((part) => (part.type === 'file' ? [part] : []));
  const textFiles: TextFileUpload[] = await Promise.all(
    (metadata?.textFiles ?? []).map(async (file) => ({
      id: file.id,
      name: file.name,
      mediaType: file.mediaType,
      text: (await readFile(file.id)).text,
    })),
  );
  return {
    text: message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
    attachments: images.flatMap((image, index) => {
      const id = metadata?.attachmentAssetIds[index];
      return id
        ? [{ id, url: image.url, mimeType: image.mediaType, name: image.filename ?? 'Image' }]
        : [];
    }),
    sectionRefs: metadata?.sectionRefs ?? [],
    textFiles,
    ...(metadata?.optionId ? { optionId: metadata.optionId } : {}),
    ...(metadata?.details ? { details: metadata.details } : {}),
  };
}
