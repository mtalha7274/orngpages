import { z } from 'zod';
import {
  AssistantActionSchema,
  AssistantLeadFormSchema,
  AssistantLinkSchema,
  AssistantPageRulesSchema,
  AssistantProactiveSchema,
  AssistantStartersSchema,
  ASSISTANT_FEATURE_LIMITS,
  BookingUrlSchema,
} from './features';
import { AssistantModelSchema } from './models';

/**
 * ORNGBOT-PLAN: the chat assistant any business can add to any website. Several bots per account, by plan
 * (ORNGBOT-APP-PLAN BA15); a bot's memory is
 * a set of sources (a crawled website, pasted text, files, one live URL or API, or pages a platform sends through the
 * public API), searched with Postgres full-text search (OB0.2). Owners manage it in the OrngBot app; visitors talk
 * to it through the popup (`/_bot/*`); platforms use the public API (`./public-api`).
 */

export * from './public-api';
export * from './connect';
export * from './models';
export * from './features';

const isoDateTime = z.iso.datetime({ offset: true });

export const ASSISTANT_LIMITS = {
  /** OB0.5: pages per website crawl. */
  crawlPages: 100,
  textSources: 20,
  textChars: 50_000,
  files: 20,
  fileBytes: 10 * 1024 * 1024,
  /** Extracted text across all of a bot's sources. */
  botChars: 5_000_000,
  /** A visitor's message. */
  messageChars: 500,
  /** Answers per conversation (the owner's test chat, the API, and visitors without a pass). */
  conversationAnswers: 30,
  /** SECURITY-FIXES-PLAN SF8.2: per conversation for a visitor with a pass, a backstop against loops. */
  verifiedConversationAnswers: 200,
  /** OB0.4: the default daily cap, and what the owner may set it to. */
  dailyCapCredits: { default: 100, min: 10, max: 2_000 },
  /** SF8.3: answers a verified visitor's network may get from one bot a minute, and a day; the owner may change them. */
  verifiedPerMinute: { default: 15, min: 5, max: 60 },
  verifiedPerDay: { default: 500, min: 50, max: 5_000 },
  /** OB0.6: conversations are deleted after this many days; leads are kept. */
  retentionDays: 90,
  allowedDomains: 10,
} as const;

export const ASSISTANT_FILE_TYPES = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
} as const;

/** `answer`: a saved answer, the owner's own answer to one question (ORNGBOT-FEATURES-PLAN BF7). */
export const AssistantSourceKindSchema = z.enum([
  'website',
  'text',
  'file',
  'live',
  'external',
  'answer',
]);
export type AssistantSourceKind = z.infer<typeof AssistantSourceKindSchema>;

export const AssistantSourceStatusSchema = z.enum(['pending', 'syncing', 'ready', 'failed']);
export type AssistantSourceStatus = z.infer<typeof AssistantSourceStatusSchema>;

export const AssistantScheduleSchema = z.enum(['daily', 'weekly']);
export type AssistantSchedule = z.infer<typeof AssistantScheduleSchema>;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1f6feb');

/**
 * ORNGBOT-ONBOARDING-PLAN (hosted) BO0.8: the popup button's icon. `auto`: OrngBot's mark (its own colours) or a
 * chat bubble (the owner's colour). `logo`: the owner's logo, on the button and at the top of the chat (`auto`
 * without a logo when there is none).
 */
export const AssistantLauncherIconSchema = z.enum([
  'auto',
  'chat',
  'sparkles',
  'help',
  'headset',
  'smile',
  'logo',
]);
export type AssistantLauncherIcon = z.infer<typeof AssistantLauncherIconSchema>;

/** The popup button's shape: a circle, or a square with round corners. */
export const AssistantLauncherShapeSchema = z.enum(['circle', 'rounded']);
export type AssistantLauncherShape = z.infer<typeof AssistantLauncherShapeSchema>;

/** A host the popup may run on: `example.com` also allows `www.example.com`. No scheme, path or port. */
export const AllowedDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    'Enter a web address like example.com',
  );

/** SF9.3: a privacy page's full address. */
export const PrivacyUrlSchema = z
  .url({ protocol: /^https?$/, error: 'Enter a full address like https://example.com/privacy' })
  .max(2_000);

export const AssistantSettingsSchema = z.object({
  /** The business the assistant speaks for, in the popup's copy ("Leave your details and {business} will reply"). */
  businessName: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(60),
  greeting: z.string().trim().min(1).max(200),
  /** The owner's brand color for the popup; null uses OrngBot's own colors (ORNGBOT-APP-PLAN BA14). */
  accentColor: hexColor.nullable(),
  position: z.enum(['right', 'left']),
  /** BO0.8: the popup button's icon. */
  launcherIcon: AssistantLauncherIconSchema,
  /** The popup's top bar in a colour of its own; null: white. Absent from servers before it. */
  headerColor: hexColor.nullable().optional(),
  /** The popup button's shape; absent: a circle. */
  launcherShape: AssistantLauncherShapeSchema.optional(),
  allowedDomains: z.array(AllowedDomainSchema).max(ASSISTANT_LIMITS.allowedDomains),
  dailyCapCredits: z
    .number()
    .int()
    .min(ASSISTANT_LIMITS.dailyCapCredits.min)
    .max(ASSISTANT_LIMITS.dailyCapCredits.max),
  paused: z.boolean(),
  /** BA22: the model it answers with. */
  model: AssistantModelSchema,
  /** SECURITY-FIXES-PLAN SF8.3: answers a visitor who passed the human check may get, a minute and a day. */
  verifiedPerMinute: z
    .number()
    .int()
    .min(ASSISTANT_LIMITS.verifiedPerMinute.min)
    .max(ASSISTANT_LIMITS.verifiedPerMinute.max),
  verifiedPerDay: z
    .number()
    .int()
    .min(ASSISTANT_LIMITS.verifiedPerDay.min)
    .max(ASSISTANT_LIMITS.verifiedPerDay.max),
  /** SF9.3: the owner's privacy page, linked under the popup's message form; null: none (an OrngPages site's own
   * privacy page is found by itself). */
  privacyUrl: PrivacyUrlSchema.nullable(),
  /** ORNGBOT-PRICING-PLAN BP5: "Powered by OrngBot" switched off; plans from Growth up honour it. */
  hideBadge: z.boolean().optional(),
  /** ORNGBOT-FEATURES-PLAN BF4: the owner's instructions (tone, offers, topics to avoid); null: none. */
  instructions: z.string().trim().max(ASSISTANT_FEATURE_LIMITS.instructionsChars).nullable(),
  /** BF5: questions a visitor can tap under the greeting. */
  starters: AssistantStartersSchema,
  /** BF6: links to the pages an answer came from. */
  showSources: z.boolean(),
  /** BF8: the lead form's fields. */
  leadForm: AssistantLeadFormSchema,
  /** BF8.4: show the form inside the chat when a visitor wants a quote or to hire the business. */
  askForDetails: z.boolean(),
  /** BF9: the owner's booking page; null: none. */
  bookingUrl: BookingUrlSchema.nullable(),
  bookingLabel: z.string().trim().min(1).max(ASSISTANT_FEATURE_LIMITS.bookingLabelChars),
  /** BF10: the teaser bubble and opening by itself. */
  proactive: AssistantProactiveSchema,
  /** BF10.4: a different greeting, teaser or starters on some pages. */
  pageRules: AssistantPageRulesSchema,
});
export type AssistantSettings = z.infer<typeof AssistantSettingsSchema>;

export const UpdateAssistantSettingsSchema = AssistantSettingsSchema.partial();
export type UpdateAssistantSettings = z.infer<typeof UpdateAssistantSettingsSchema>;

export const AssistantSourceSchema = z.object({
  id: z.string(),
  kind: AssistantSourceKindSchema,
  /** `external` sources: the platform's own id for the page (ORNGBOT-APP-PLAN BA6.3). */
  externalId: z.string().nullable(),
  title: z.string(),
  url: z.string().nullable(),
  schedule: AssistantScheduleSchema.nullable(),
  status: AssistantSourceStatusSchema,
  error: z.string().nullable(),
  pages: z.number().int(),
  chars: z.number().int(),
  lastSyncedAt: isoDateTime.nullable(),
  nextSyncAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
});
export type AssistantSource = z.infer<typeof AssistantSourceSchema>;

/**
 * One source with a preview of what the bot learned from it, for the Memory page's right pane: the pasted text as
 * written, the pages a website was read from, and its first passages.
 */
export const AssistantSourceDetailSchema = z.object({
  source: AssistantSourceSchema,
  /** Pasted text as the owner wrote it; null for every other kind. */
  text: z.string().nullable(),
  /** The pages read, with how many passages each gave (websites, live addresses). */
  pages: z.array(z.object({ url: z.string(), title: z.string(), passages: z.number().int() })),
  passages: z.array(
    z.object({ heading: z.string(), body: z.string(), pageUrl: z.string().nullable() }),
  ),
  passageCount: z.number().int(),
});
export type AssistantSourceDetail = z.infer<typeof AssistantSourceDetailSchema>;

/** The answer mode the popup is in: `message` takes messages only (no credits, daily cap reached, paused). */
export const AssistantModeSchema = z.enum(['chat', 'message']);
export type AssistantMode = z.infer<typeof AssistantModeSchema>;

/** Why the popup takes messages instead of answering, for the owner's dashboard. */
export const AssistantPauseReasonSchema = z.enum([
  'paused',
  'credits',
  'daily_cap',
  'empty',
  'off',
  /** ORNGBOT-PRICING-PLAN BP0.8: over the account's OrngBot plan (a downgrade or a plan ending). */
  'plan',
]);
export type AssistantPauseReason = z.infer<typeof AssistantPauseReasonSchema>;

/**
 * CLONE-IMPORT-PLAN MB1.2: a bot's memory, the text read from all its sources against its plan's limit (a partner's
 * bots: the partner bots' limit). The same sum the "memory is full" check uses.
 */
export const AssistantMemoryUsageSchema = z.object({
  usedChars: z.number().int(),
  limitChars: z.number().int(),
});
export type AssistantMemoryUsage = z.infer<typeof AssistantMemoryUsageSchema>;

/**
 * `GET /public/bots/{botId}/sources` and OrngPages' `GET /projects/:id/chatbot/sources`. `memory` is always sent;
 * it's optional here because an older server answers without it.
 */
export const AssistantSourceListSchema = z.object({
  items: z.array(AssistantSourceSchema),
  memory: AssistantMemoryUsageSchema.optional(),
});
export type AssistantSourceList = z.infer<typeof AssistantSourceListSchema>;

export const AssistantBotSchema = z.object({
  id: z.string(),
  publicId: z.string(),
  settings: AssistantSettingsSchema,
  sources: z.array(AssistantSourceSchema),
  mode: AssistantModeSchema,
  /** Set when `mode` is `message`. */
  reason: AssistantPauseReasonSchema.nullable(),
  /** The line to paste into a site. */
  snippet: z.string(),
  /** The logo in the popup's header, or null. */
  logoUrl: z.string().nullable(),
  /** SECURITY-FIXES-PLAN SF9.1: the Settings preview's page on the widget host (it takes the settings by message). */
  previewUrl: z.string(),
  today: z.object({ answers: z.number().int(), costMicros: z.number().int() }),
  /** MB1.2: memory used against the plan's limit. */
  memory: AssistantMemoryUsageSchema,
  createdAt: isoDateTime,
});
export type AssistantBot = z.infer<typeof AssistantBotSchema>;

/** One of the account's bots in the bot switcher and on All bots (ORNGBOT-APP-PLAN BA15). */
export const AssistantBotSummarySchema = z.object({
  id: z.string(),
  publicId: z.string(),
  name: z.string(),
  businessName: z.string(),
  mode: AssistantModeSchema,
  reason: AssistantPauseReasonSchema.nullable(),
  /** Sources in memory and the text read from them. */
  sources: z.number().int(),
  chars: z.number().int(),
  today: z.object({ answers: z.number().int(), costMicros: z.number().int() }),
  createdAt: isoDateTime,
});
export type AssistantBotSummary = z.infer<typeof AssistantBotSummarySchema>;

/** `GET /assistant`: the account's bots, oldest first, and how many its plan allows (BA15.1). */
export const AssistantStateSchema = z.object({
  /** The account may use the assistant (the operator switch and the per-account allowlist). */
  available: z.boolean(),
  bots: z.array(AssistantBotSummarySchema),
  /** Bots the account's plan includes. Over it after a downgrade, every bot keeps working; new ones wait. */
  limit: z.number().int(),
  /** The newest project's business name, to suggest for a new bot. */
  suggestedBusinessName: z.string().nullable(),
});
export type AssistantState = z.infer<typeof AssistantStateSchema>;

/** A new bot is called what the owner types; the business name starts the same and can be changed in Settings. */
export const CreateBotSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the bot').max(60).optional(),
    businessName: z.string().trim().min(1, 'Name the business').max(80).optional(),
  })
  .refine((input) => input.name || input.businessName, { message: 'Name the bot' });
export type CreateBot = z.infer<typeof CreateBotSchema>;

/** ORNGBOT-APP-PLAN section 18 (BA16): an invitation to move a bot to another account. */
export const BotTransferSchema = z.object({
  id: z.string(),
  recipientEmail: z.string(),
  expiresAt: isoDateTime,
  /** Null while the email hasn't gone out (Resend sends it again). */
  sentAt: isoDateTime.nullable(),
});
export type BotTransfer = z.infer<typeof BotTransferSchema>;

export const SendBotTransferSchema = z.object({
  email: z.email('Enter an email address').max(254),
});
export type SendBotTransfer = z.infer<typeof SendBotTransferSchema>;

/** What the receiver sees before accepting. */
export const BotTransferInvitationSchema = z.object({
  botName: z.string(),
  businessName: z.string(),
  senderName: z.string().nullable(),
  senderEmail: z.string(),
  recipientEmail: z.string(),
  expiresAt: isoDateTime,
  /** Sites the popup keeps running on (`allowedDomains`). */
  allowedDomains: z.array(z.string()),
  sources: z.number().int(),
  conversations: z.number().int(),
  leads: z.number().int(),
  /** The receiver's room: accepting fails at the limit. */
  botCount: z.number().int(),
  botLimit: z.number().int(),
});
export type BotTransferInvitation = z.infer<typeof BotTransferInvitationSchema>;

export const CreateTextSourceSchema = z.object({
  kind: z.literal('text'),
  title: z.string().trim().min(1).max(120),
  text: z.string().trim().min(1).max(ASSISTANT_LIMITS.textChars),
});
export const CreateWebsiteSourceSchema = z.object({
  kind: z.literal('website'),
  url: z.url({ protocol: /^https?$/ }).max(2_000),
});
export const CreateLiveSourceSchema = z.object({
  kind: z.literal('live'),
  title: z.string().trim().min(1).max(120),
  url: z.url({ protocol: /^https?$/ }).max(2_000),
  schedule: AssistantScheduleSchema,
});
export const CreateSourceSchema = z.discriminatedUnion('kind', [
  CreateTextSourceSchema,
  CreateWebsiteSourceSchema,
  CreateLiveSourceSchema,
]);
export type CreateSource = z.infer<typeof CreateSourceSchema>;

export const UpdateTextSourceSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  text: z.string().trim().min(1).max(ASSISTANT_LIMITS.textChars).optional(),
});
export type UpdateTextSource = z.infer<typeof UpdateTextSourceSchema>;

export const AssistantOutcomeSchema = z.enum(['answered', 'no_answer', 'limited', 'error']);
export type AssistantOutcome = z.infer<typeof AssistantOutcomeSchema>;

export const AssistantMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['visitor', 'assistant']),
  text: z.string(),
  outcome: AssistantOutcomeSchema.nullable(),
  /** Titles of the passages the answer was given (owner view only). */
  passages: z.array(z.string()),
  /** BF6: the pages the answer linked to. */
  links: z.array(AssistantLinkSchema).optional(),
  costMicros: z.number().int(),
  createdAt: isoDateTime,
});
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;

export const AssistantConversationSummarySchema = z.object({
  id: z.string(),
  firstMessage: z.string(),
  messageCount: z.number().int(),
  answeredCount: z.number().int(),
  costMicros: z.number().int(),
  pageUrl: z.string().nullable(),
  country: z.string().nullable(),
  hasLead: z.boolean(),
  test: z.boolean(),
  lastMessageAt: isoDateTime,
});
export type AssistantConversationSummary = z.infer<typeof AssistantConversationSummarySchema>;

export const AssistantConversationSchema = AssistantConversationSummarySchema.extend({
  messages: z.array(AssistantMessageSchema),
});
export type AssistantConversation = z.infer<typeof AssistantConversationSchema>;

/** BF8: a custom field's answer, with its label as the form showed it. */
export const AssistantLeadFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
});
export type AssistantLeadField = z.infer<typeof AssistantLeadFieldSchema>;

export const AssistantLeadSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** BF8: null for a lead that left only a phone number. */
  email: z.string().nullable(),
  phone: z.string().nullable(),
  fields: z.array(AssistantLeadFieldSchema),
  message: z.string(),
  conversationId: z.string().nullable(),
  contactId: z.string().nullable(),
  createdAt: isoDateTime,
});
export type AssistantLead = z.infer<typeof AssistantLeadSchema>;

export const AssistantUsageDaySchema = z.object({
  day: z.string(),
  answers: z.number().int(),
  noAnswers: z.number().int(),
  limited: z.number().int(),
  costMicros: z.number().int(),
  /** BF9.6: clicks on the booking button. */
  bookingClicks: z.number().int().optional(),
});
export type AssistantUsageDay = z.infer<typeof AssistantUsageDaySchema>;

/** ORNGBOT-APP-PLAN BA5.3: the OrngBot dashboard, for the last `days` days. */
export const InsightsRangeSchema = z.enum(['7', '30', '90']);
export type InsightsRange = z.infer<typeof InsightsRangeSchema>;

export const AssistantTotalsSchema = z.object({
  conversations: z.number().int(),
  answers: z.number().int(),
  noAnswers: z.number().int(),
  leads: z.number().int(),
  costMicros: z.number().int(),
  /** BF9.6. */
  bookingClicks: z.number().int().optional(),
});
export type AssistantTotals = z.infer<typeof AssistantTotalsSchema>;

export const AssistantInsightsSchema = z.object({
  days: z.number().int(),
  totals: AssistantTotalsSchema,
  /** The same numbers for the period just before, for the change shown under each number. */
  previous: AssistantTotalsSchema,
  /** One row per day, oldest first, days without use included as zeros. */
  daily: z.array(AssistantUsageDaySchema),
  /** Visitor questions that ended in "not in memory", the same words counted together, latest first. */
  unanswered: z.array(
    z.object({ question: z.string(), count: z.number().int(), lastAskedAt: isoDateTime }),
  ),
  /** The pages where most conversations started. */
  topPages: z.array(z.object({ page: z.string(), conversations: z.number().int() })),
});
export type AssistantInsights = z.infer<typeof AssistantInsightsSchema>;

/** Visitor API (`/_bot/*`). */

export const VisitorConfigSchema = z.object({
  mode: AssistantModeSchema,
  name: z.string(),
  greeting: z.string(),
  /** Null: OrngBot's own colors. */
  accentColor: z.string().nullable(),
  position: z.enum(['right', 'left']),
  /** BO0.8: the popup button's icon; absent: `auto`. */
  launcherIcon: AssistantLauncherIconSchema.optional(),
  /** The popup's top bar colour; null or absent: white. */
  headerColor: z.string().nullable().optional(),
  /** The popup button's shape; absent: a circle. */
  launcherShape: AssistantLauncherShapeSchema.optional(),
  /** The business's name, used in the popup's copy. */
  business: z.string(),
  /** The owner's logo in the popup's header; null shows OrngBot's mark (or a chat icon on their colour). */
  logoUrl: z.string().nullable(),
  /** SECURITY-FIXES-PLAN SF8.1: the human check's frame on the widget host, loaded when the popup opens; null: off. */
  check: z.string().nullable(),
  /** SF9.3: the business's privacy page, linked under the message form; null: none. */
  privacyUrl: z.string().nullable(),
  /** ORNGBOT-PRICING-PLAN BP5: "Powered by OrngBot" under the box; null on plans that switched it off and on partner
   * bots. */
  badge: z.object({ text: z.string(), url: z.string() }).nullable().optional(),
  /** ORNGBOT-FEATURES-PLAN BF5: questions to tap under the greeting. */
  starters: z.array(z.string()).optional(),
  /** BF8: the lead form; absent: name, email and message. */
  leadForm: AssistantLeadFormSchema.optional(),
  /** BF9: the booking button; null: none. */
  booking: z.object({ url: z.string(), label: z.string() }).nullable().optional(),
  /** BF10: the teaser bubble; null: off. */
  proactive: z
    .object({
      teaser: z.string(),
      delaySeconds: z.number().int(),
      scrollPercent: z.number().int().nullable(),
      autoOpenDesktop: z.boolean(),
    })
    .nullable()
    .optional(),
  /** BF10.4: per-page greeting, teaser and starters. */
  pageRules: AssistantPageRulesSchema.optional(),
});
export type VisitorConfig = z.infer<typeof VisitorConfigSchema>;

/** A visitor id or conversation id the popup made itself: 16 to 64 URL-safe characters. */
const clientId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const VisitorChatRequestSchema = z.object({
  visitorId: clientId,
  conversationId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1).max(ASSISTANT_LIMITS.messageChars),
  /** The page the popup is on (host and path are kept; the query string is dropped). */
  pageUrl: z.string().max(2_000).optional(),
});
export type VisitorChatRequest = z.infer<typeof VisitorChatRequestSchema>;

/** One server-sent event of an answer. */
export const VisitorChatEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    /** ORNGBOT-HARDENING-PLAN OA2.6: null when the request was refused before a conversation was made. */
    conversationId: z.string().nullable(),
    /** SECURITY-FIXES-PLAN SF8.1: whether the request's pass counted; false after a pass was sent means get a new one. */
    verified: z.boolean().optional(),
  }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({
    type: z.literal('done'),
    outcome: AssistantOutcomeSchema,
    /** Show the leave-a-message form under the reply. */
    offerForm: z.boolean(),
    /** The popup switches to message-only (credits ran out, cap reached). */
    mode: AssistantModeSchema,
    /** ORNGBOT-FEATURES-PLAN BF6: the pages the answer came from. */
    links: z.array(AssistantLinkSchema).optional(),
    /** BF8.4, BF9: the lead card or the booking button under the answer. */
    action: AssistantActionSchema.nullable().optional(),
  }),
]);
export type VisitorChatEvent = z.infer<typeof VisitorChatEventSchema>;

/** BF8: a phone number as people type it: digits, spaces and + ( ) - . */
export const VisitorPhoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[\d\s().-]{7,30}$/, 'Enter a phone number')
  .refine((value) => value.replace(/\D/g, '').length >= 7, 'Enter a phone number');

export const VisitorLeadRequestSchema = z.object({
  visitorId: clientId,
  conversationId: z.string().uuid().nullable().optional(),
  /** BF8: which of these are needed follows the bot's lead form (checked on the server). */
  name: z.string().trim().max(100).default(''),
  email: z.union([z.literal(''), z.email().max(254)]).default(''),
  phone: z.union([z.literal(''), VisitorPhoneSchema]).default(''),
  /** BF8: the custom fields' answers, by key. */
  fields: z
    .record(z.string().max(40), z.string().max(ASSISTANT_FEATURE_LIMITS.fieldValueChars))
    .default({}),
  message: z.string().trim().max(2_000).default(''),
  /** Honeypot: hidden from people, filled by bots. */
  company: z.string().max(200).default(''),
  /** When the form was shown (ms since epoch); a submission faster than a person can type is dropped. */
  shownAt: z.number().int().positive(),
});
export type VisitorLeadRequest = z.infer<typeof VisitorLeadRequestSchema>;

/** SECURITY-FIXES-PLAN SF8.1: the Turnstile action the check frame solves; a token made for another form doesn't count. */
export const ASSISTANT_TURNSTILE_ACTION = 'orngbot';

/** SF8.1: the header the popup sends its pass in, with every answer request. */
export const VISITOR_PASS_HEADER = 'x-orngbot-pass';

/** `POST /_bot/v1/verify`: the Turnstile token the check frame got. */
export const VisitorVerifyRequestSchema = z.object({ token: z.string().min(1).max(4_000) });
export type VisitorVerifyRequest = z.infer<typeof VisitorVerifyRequestSchema>;

/** The pass: good for this bot, from this visitor's network, until `expiresAt` (ms since epoch). */
export const VisitorPassSchema = z.object({ pass: z.string(), expiresAt: z.number().int() });
export type VisitorPass = z.infer<typeof VisitorPassSchema>;

/** The line an owner pastes into a site that isn't on OrngPages. */
/** A logo the owner uploads for the popup's header: resized to a small square on the server. */
export const ASSISTANT_LOGO = {
  maxBytes: 2 * 1024 * 1024,
  types: ['image/png', 'image/jpeg', 'image/webp'] as readonly string[],
  /** Pixels per side once resized. */
  size: 128,
};

/**
 * Where a bot's logo loads from the owner's screens, outside sites and OrngBot's front page: the API (`API_URL`), so
 * it works the same locally and live. OrngPages sites load it from their own host instead (`/_bot/logo`, their CSP).
 * `v` changes with every upload, so it can be cached for good.
 */
export function assistantLogoUrl(apiUrl: string, publicId: string, version: number): string {
  return `${apiUrl.replace(/\/$/, '')}/api/v1/public/logos/${publicId}?v=${version}`;
}

export function assistantSnippet(widgetHost: string, publicId: string): string {
  return `<script src="https://${widgetHost}/_bot/v1.js" data-bot="${publicId}" async></script>`;
}

/** Whether `host` is one of the bot's allowed domains (a domain also allows its `www.` and other subdomains). */
export function hostAllowed(host: string, allowedDomains: readonly string[]): boolean {
  const clean = host.toLowerCase().replace(/\.$/, '');
  return allowedDomains.some((domain) => clean === domain || clean.endsWith(`.${domain}`));
}

/**
 * ORNGBOT-ONBOARDING-PLAN (hosted) BO3: what the journey's first questions ask. `goal`: what the bot does first (it
 * shapes the starting instructions); `heardFrom` and `size`: for our own numbers. Every answer may be skipped.
 */
export const ONBOARDING_GOALS = ['support', 'sales', 'bookings', 'other'] as const;
export const ONBOARDING_HEARD_FROM = [
  'search',
  'chatgpt',
  'claude',
  'other_ai',
  'friend',
  'social',
  'youtube',
  'another_site',
  'orngpages',
  'other',
] as const;
export const ONBOARDING_SIZES = ['solo', 'small', 'medium', 'large'] as const;

export const OnboardingAnswersSchema = z.object({
  goal: z.enum(ONBOARDING_GOALS).nullable(),
  /** The owner's own words when `goal` is `other`. */
  goalText: z.string().trim().max(200).nullable(),
  heardFrom: z.array(z.enum(ONBOARDING_HEARD_FROM)).max(ONBOARDING_HEARD_FROM.length),
  size: z.enum(ONBOARDING_SIZES).nullable(),
});
export type OnboardingAnswers = z.infer<typeof OnboardingAnswersSchema>;

/** BO3: a website's name, brand colour and icon, read from its home page for the journey's first preview. */
export const SiteBrandRequestSchema = z.object({ url: z.string().trim().min(3).max(2_000) });
export const SiteBrandSchema = z.object({
  /** The home page's address after redirects. */
  url: z.string(),
  host: z.string(),
  /** The site's own name (`og:site_name`, else the title's first part); null when it has none. */
  name: z.string().nullable(),
  /** A brand colour (`theme-color` and its kin), as `#rrggbb`; null when the site has none that reads as a brand. */
  color: z.string().nullable(),
  /** The best square icon (Apple touch icon, else the largest declared icon); null when there's none. */
  iconUrl: z.string().nullable(),
});
export type SiteBrand = z.infer<typeof SiteBrandSchema>;

/** BO3: the site's icon as the bot's logo. */
export const LogoFromUrlSchema = z.object({ url: z.url({ protocol: /^https?$/ }).max(2_000) });
