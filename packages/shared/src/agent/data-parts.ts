import { z } from 'zod';
import { SecretRequestDataSchema } from '../app/api';
import { type BuildStatusData, BuildStatusDataSchema } from './build-status';
import { DetailsFormDataSchema, SuggestionItemSchema } from './details';
import { ChatCardSchema, OptionsPromptSchema } from './primitives';

const isoDateTime = z.iso.datetime({ offset: true });

export const PlanItemStatusSchema = z.enum(['pending', 'in_progress', 'done', 'skipped']);
export type PlanItemStatus = z.infer<typeof PlanItemStatusSchema>;

export const PlanItemSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().min(1).max(80),
  status: PlanItemStatusSchema,
});
export type PlanItem = z.infer<typeof PlanItemSchema>;

/** The live checklist for requests with 3+ steps (`update_plan`). */
export const PlanDataSchema = z.object({
  items: z.array(PlanItemSchema).max(12),
  /** PLAN-MODE-PLAN PM1: the planner's plan for the owner (markdown). While `items` is empty it's still being written
   * and shows faded; once the steps arrive its first line introduces the outline and the rest folds under it. */
  draft: z.string().max(4_000).optional(),
});

/** One friendly row per tool call. `label` while running, `summary` once done. */
export const StepDataSchema = z.object({
  toolCallId: z.string().min(1),
  label: z.string(),
  status: z.enum(['running', 'done', 'failed']),
  summary: z.string().nullable(),
  changeSetId: z.string().nullable(),
  affectedSectionIds: z.array(z.string()).default([]),
  before: z.string().nullable(),
  after: z.string().nullable(),
  undone: z.boolean().default(false),
  /** CHAT-PANEL-PLAN CP3.2: the plan step this row belongs to (a planned build's `p1`…), so it nests under it. */
  planItemId: z.string().optional(),
  /** BUILDER-QUALITY-PLAN BQ11.1: done, but what it says wasn't confirmed (a check that couldn't fully run), so the row
   * shows a neutral mark instead of a green tick. */
  unverified: z.boolean().optional(),
});
export type StepData = z.infer<typeof StepDataSchema>;

export const PageUpdatedDataSchema = z.object({
  contentVersion: z.number().int().nonnegative(),
  changeSetId: z.string().min(1),
  affectedSectionIds: z.array(z.string()),
  themeChanged: z.boolean(),
  settingsChanged: z.boolean(),
});
export type PageUpdatedData = z.infer<typeof PageUpdatedDataSchema>;

/** Transient: drives the preview's "The AI is working here" shimmer. */
export const EditingSectionDataSchema = z.object({
  sectionIds: z.array(z.string()),
  active: z.boolean(),
});
export type EditingSectionData = z.infer<typeof EditingSectionDataSchema>;

export const ApprovalKindSchema = z.enum([
  'publish',
  'remove_section',
  'remove_page',
  'big_redesign',
  /** DYNAMIC-SITES-PLAN DY2.3: removing several records, or fields that hold values. */
  'remove_records',
  'remove_fields',
]);
export type ApprovalKind = z.infer<typeof ApprovalKindSchema>;

/** A risky action paused for the owner's go-ahead (A4.6). `answer` is filled in once they respond. */
export const ApprovalDataSchema = z.object({
  toolCallId: z.string().min(1),
  kind: ApprovalKindSchema,
  title: z.string(),
  body: z.string().nullable(),
  confirmLabel: z.string(),
  cancelLabel: z.string(),
  answer: z.enum(['approved', 'declined']).nullable().default(null),
});
export type ApprovalData = z.infer<typeof ApprovalDataSchema>;

/** Transient: a queued run in this chat just started, or its position changed. */
export const QueueDataSchema = z.object({
  state: z.enum(['queued', 'started', 'cancelled']),
  position: z.number().int().nullable(),
  blockingSessionTitle: z.string().nullable(),
});
export type QueueData = z.infer<typeof QueueDataSchema>;

export const CompactionDataSchema = z.object({
  compactionId: z.string().min(1),
  createdAt: isoDateTime,
});
export type CompactionData = z.infer<typeof CompactionDataSchema>;

/** Legacy next-step chips (suggest_next_steps was removed, PRODUCT-REVIEW §1): kept so old chats still load. */
export const SuggestionsDataSchema = z.object({ items: z.array(SuggestionItemSchema).max(3) });
export type SuggestionsData = z.infer<typeof SuggestionsDataSchema>;

/** Every custom `data-*` part (A1.2), keyed by name without the `data-` prefix — exactly the shape the AI
 * SDK's `dataPartSchemas` option expects on the client. */
/** Transient: the chat intake finished; the first build is starting (the new-site screen opens the builder). */
export const IntakeCompleteDataSchema = z.object({ done: z.literal(true) });

/** PRICING-UPDATED-PLAN Z4.4: what this message cost. `pending` while the job runs (the chat shows nothing then,
 * Z0.8), then `charged` with the real cost or `not_charged` (it failed). Amounts are micro-dollars (1 credit =
 * 10,000). `credits` and `balance` are whole credits on messages saved before fractional credits. */
export const CreditsDataSchema = z.object({
  action: z.enum(['quick', 'section', 'redesign', 'build', 'ask']),
  state: z.enum(['pending', 'charged', 'not_charged']),
  usedMicros: z.number().int().optional(),
  balanceMicros: z.number().int().nullable().optional(),
  credits: z.number().optional(),
  balance: z.number().nullable().optional(),
});
export type CreditsData = z.infer<typeof CreditsDataSchema>;

/** CAPABILITIES-PLAN CB3: the AI turned capabilities on; a row in the chat, and the project panel shows them. */
export const CapabilityDataSchema = z.object({
  enabled: z.array(z.string()),
  label: z.string(),
});
export type CapabilityData = z.infer<typeof CapabilityDataSchema>;

/**
 * A message the owner added while the AI was working, at the point in its reply where the AI took it in (its next
 * step). The chat shows the owner's bubble there; until then it waits above the message box.
 */
export const SteerDataSchema = z.object({
  messageId: z.string(),
  text: z.string(),
});
export type SteerData = z.infer<typeof SteerDataSchema>;

/**
 * EXTERNAL-BACKEND-PLAN EB9.3: what only the owner can do for their Supabase, asked in the chat. The card holds no
 * answer: it reads how things are from the server, so a reload, a second tab and the Supabase page always agree.
 * `connect`: approve the account. `change`: yes or no to a change that waits.
 */
export const BackendAskDataSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('connect') }),
  z.object({ kind: z.literal('change'), changeId: z.uuid(), title: z.string() }),
]);
export type BackendAskData = z.infer<typeof BackendAskDataSchema>;

/** EB9.3: the `optionId` of a message that starts the work again after the owner's part: their account is connected, or
 * they said yes or no to a change. Sent by the server, or by the card's Continue. */
export const BACKEND_CONNECTED_OPTION = 'backend-connected';
export const BACKEND_ANSWERED_OPTION = 'backend-answered';
/** The owner's words for the first one. */
export const BACKEND_CONNECTED_TEXT = 'Supabase is connected. Carry on.';

export const agentDataPartSchemas = {
  steer: SteerDataSchema,
  capability: CapabilityDataSchema,
  credits: CreditsDataSchema,
  plan: PlanDataSchema,
  step: StepDataSchema,
  'page-updated': PageUpdatedDataSchema,
  'editing-section': EditingSectionDataSchema,
  options: OptionsPromptSchema,
  details: DetailsFormDataSchema,
  secret: SecretRequestDataSchema,
  backend: BackendAskDataSchema,
  card: ChatCardSchema,
  approval: ApprovalDataSchema,
  queue: QueueDataSchema,
  compaction: CompactionDataSchema,
  suggestions: SuggestionsDataSchema,
  'intake-complete': IntakeCompleteDataSchema,
  /** BUILDER-ENHANCEMENTS J9: transient, the build's phase in code's words (chat live line, building canvas). */
  'build-status': BuildStatusDataSchema,
};

// A type alias (not an interface) so it satisfies the AI SDK's `UIDataTypes` (`Record<string, unknown>`).
export type AgentDataParts = {
  plan: z.infer<typeof PlanDataSchema>;
  step: StepData;
  'page-updated': PageUpdatedData;
  'editing-section': EditingSectionData;
  options: z.infer<typeof OptionsPromptSchema>;
  details: z.infer<typeof DetailsFormDataSchema>;
  secret: z.infer<typeof SecretRequestDataSchema>;
  backend: BackendAskData;
  card: z.infer<typeof ChatCardSchema>;
  approval: ApprovalData;
  queue: QueueData;
  compaction: CompactionData;
  suggestions: SuggestionsData;
  'intake-complete': z.infer<typeof IntakeCompleteDataSchema>;
  credits: CreditsData;
  capability: CapabilityData;
  steer: SteerData;
  'build-status': BuildStatusData;
};

export type AgentDataPartName = keyof typeof agentDataPartSchemas;
