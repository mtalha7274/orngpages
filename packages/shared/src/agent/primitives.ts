import { z } from 'zod';
import { SOURCE_REF_RE } from '../code/content-edit';

const isoDateTime = z.iso.datetime({ offset: true });

export const ChatAttachmentSchema = z.object({
  id: z.string().min(1),
  url: z.url(),
  mimeType: z.string(),
  name: z.string(),
});
export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

export const SectionRefSchema = z.object({
  sectionId: z.string().min(1),
  label: z.string(),
  /** One element in the section, pointed at from the Content panel: where its JSX is (EDIT-MODE-PLAN E4). */
  source: z.string().max(300).regex(SOURCE_REF_RE).optional(),
});
export type SectionRef = z.infer<typeof SectionRefSchema>;

/** A single-answer question offers at most this many answers; a multi-select one up to `MAX_MULTI_SELECT_OPTIONS`. */
export const MAX_OPTIONS = 5;
export const MAX_MULTI_SELECT_OPTIONS = 7;
/** The option id sent when the owner writes their own answer instead of picking one. */
export const OTHER_OPTION_ID = 'other';
/** Several picked answers travel as one `optionId`, joined with this. */
export const OPTION_ID_SEPARATOR = ',';

export const ChatOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  /** Shown with a "Recommended" tag; at most one per prompt. */
  recommended: z.boolean().optional(),
});
export type ChatOption = z.infer<typeof ChatOptionSchema>;

export const OptionsPromptSchema = z.object({
  question: z.string(),
  options: z.array(ChatOptionSchema).min(1).max(MAX_MULTI_SELECT_OPTIONS),
  allowFreeText: z.boolean().default(false),
  /** The owner may pick several answers, then send them together. */
  multiSelect: z.boolean().default(false),
  /** Set once the owner has answered; older prompts render read-only (F7.4.3). */
  answeredOptionId: z.string().nullable().default(null),
  /** Every answer picked (several for a multi-select prompt; `OTHER_OPTION_ID` for a written answer). */
  answeredOptionIds: z.array(z.string()).default([]),
  /** PLAN-MODE-PLAN PM3: asked by the planner before it plans; the answer goes back to the planner, in the build lane. */
  planner: z.boolean().default(false),
  /** EB9.3: only our own code sets it, on the question about what Supabase bills: only a yes to that one agrees. */
  purpose: z.literal('backend-cost').optional(),
});
export type OptionsPromptData = z.infer<typeof OptionsPromptSchema>;

export const DnsRecordSchema = z.object({
  type: z.string(),
  name: z.string(),
  value: z.string(),
});
export type DnsRecord = z.infer<typeof DnsRecordSchema>;

export const StockPhotoSchema = z.object({
  id: z.string().min(1),
  url: z.url(),
  photographer: z.string(),
});
export type StockPhoto = z.infer<typeof StockPhotoSchema>;

/** Rich inline cards rendered from `card` SSE events and persisted `ChatMessage.cards` (F7.7). */
export const ChatCardSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('publish'), url: z.url(), publishedAt: isoDateTime }),
  z.object({
    kind: z.literal('domain'),
    hostname: z.string(),
    status: z.enum(['PENDING', 'VERIFIED', 'FAILED']),
    records: z.array(DnsRecordSchema),
    guideUrl: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('payment_required'),
    priceLabel: z.string(),
    features: z.array(z.string()),
  }),
  z.object({ kind: z.literal('stock_photos'), photos: z.array(StockPhotoSchema) }),
  /** PRICING-PLAN P4.1: the balance doesn't cover this message; nothing ran and nothing was charged. Or (`resumable`)
   * it ran out partway through a job. */
  z.object({
    kind: z.literal('out_of_credits'),
    action: z.enum(['quick', 'section', 'redesign', 'build', 'ask']),
    /** Micro-dollars: the least a job needs to start, and what the owner has. */
    neededMicros: z.number().int().optional(),
    balanceMicros: z.number().int().optional(),
    /** Whole credits, on cards saved before fractional credits. */
    needed: z.number().optional(),
    balance: z.number().optional(),
    /** SIGNUP-ABUSE-PLAN S1.3: the welcome credits were held back for this account. */
    welcomeWithheld: z.boolean().optional(),
    /** Z11: micros owed after a used credit pack was refunded or charged back; AI actions wait until it's paid. */
    debtMicros: z.number().int().optional(),
    /** BUILDER-QUALITY-PLAN BQ0.4: the job ran out partway; its work is saved and Continue picks it up. */
    resumable: z.boolean().optional(),
    /** TEAMS-PLAN TM4: a member's run on the owner's credits: they ask the owner, never buy. */
    ownerName: z.string().optional(),
    /** TM4: the owner's monthly limit for this member is reached (the owner's balance may be fine). */
    memberLimit: z.boolean().optional(),
  }),
  /** A link the owner shared, as the AI read it: what the page is, plus any colors found in it. */
  z.object({
    kind: z.literal('link'),
    url: z.url(),
    host: z.string(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    colors: z.array(z.string().regex(/^#[0-9a-f]{6}$/)).max(12),
  }),
  /** CODE-EXPORT-PLAN CE1.13.5: the run hit files the owner locked from the AI. `paths` are the locks to lift (a
   * folder lock ends with `/`); Unlock removes them and sends a follow-up so the AI carries on. */
  z.object({
    kind: z.literal('code_locked'),
    paths: z.array(z.string().min(1)).min(1).max(5),
  }),
  /** AI-KEYS-PLAN AK8.4: a key the owner asked the agent for. The owner clicks Create and sees it once; the key never
   * passes through the chat or the model. */
  z.object({
    kind: z.literal('ai_key'),
    name: z.string().min(1).max(60),
    monthlyCapCredits: z.number().positive().nullable(),
    requestedAt: isoDateTime,
  }),
]);
export type ChatCard = z.infer<typeof ChatCardSchema>;
export type ChatCardKind = ChatCard['kind'];

export const ChangeSetSchema = z.object({
  id: z.string().min(1),
  summary: z.string(),
  createdAt: isoDateTime,
  revertedAt: isoDateTime.nullable(),
});
export type ChangeSet = z.infer<typeof ChangeSetSchema>;
