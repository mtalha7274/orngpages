import { z } from 'zod';
import { DetailsAnswerSchema } from './details';
import { SectionRefSchema } from './primitives';
import { TextFileMetaSchema } from './text-attachment';

const isoDateTime = z.iso.datetime({ offset: true });

/** Lifecycle tag on a message (AGENT-PLAN §5). `queued` / `steered` / `cancelled` only ever apply to user
 * messages; `streaming` / `stopped` / `failed` only to assistant ones. */
export const AgentMessageStatusSchema = z.enum([
  'streaming',
  'complete',
  'stopped',
  'failed',
  'queued',
  'steered',
  'cancelled',
]);
export type AgentMessageStatus = z.infer<typeof AgentMessageStatusSchema>;

/** Metadata attached to every `AgentUIMessage` (A1.1). */
export const AgentMessageMetadataSchema = z.object({
  createdAt: isoDateTime,
  runId: z.string().nullable().default(null),
  status: AgentMessageStatusSchema.default('complete'),
  /** User messages: sections the owner pointed at in the preview. */
  sectionRefs: z.array(SectionRefSchema).default([]),
  /** User messages: uploaded images attached to the message. */
  attachmentAssetIds: z.array(z.string()).default([]),
  /** User messages: text files attached to the message (CHAT-ATTACHMENTS-PLAN FA4); their text is fetched on open. */
  textFiles: z.array(TextFileMetaSchema).default([]),
  /** User messages: set when the owner tapped a presented option instead of typing. */
  optionId: z.string().nullable().default(null),
  /** User messages: the owner saved a details form (APP-INTENT-PLAN AD10); the AI reads these values as data. */
  details: DetailsAnswerSchema.optional(),
  /** Assistant messages: the model that wrote the reply (shown in the chat instead of an assistant name). */
  model: z.string().optional(),
  /** Assistant messages, development only (never set in production): every model the turn called, by purpose, in
   * the order first used. Shown under the reply in a dev build. */
  models: z
    .array(z.object({ purpose: z.string(), model: z.string(), calls: z.number().int() }))
    .optional(),
});
export type AgentMessageMetadata = z.infer<typeof AgentMessageMetadataSchema>;
