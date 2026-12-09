import type { UIMessage } from 'ai';
import { z } from 'zod';
import type { AgentDataParts } from './data-parts';
import type { AgentMessageMetadata } from './metadata';

/** Every chat message the dashboard renders (A1.3). Tool parts are persisted (the model needs them) but
 * never rendered; the owner only ever sees `data-step` rows. */
export type AgentUIMessage = UIMessage<AgentMessageMetadata, AgentDataParts>;
export type AgentUIMessagePart = AgentUIMessage['parts'][number];

/** Loose on purpose: `parts` are validated by the AI SDK's own `validateUIMessages` where it matters. */
export const AgentUIMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant', 'system']),
  parts: z.array(z.looseObject({ type: z.string() })),
  metadata: z.looseObject({}).optional(),
});

export const MessagesPageSchema = z.object({
  items: z.array(AgentUIMessageSchema),
  /** Pass as `before` for the next (older) page; `null` once the oldest message has been reached. */
  nextCursor: z.string().nullable(),
});
export interface MessagesPage {
  items: AgentUIMessage[];
  nextCursor: string | null;
}
