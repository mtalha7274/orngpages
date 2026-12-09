import { z } from 'zod';

/**
 * ORNGBOT-FEATURES-PLAN (BF*): owner instructions, starter questions, source links, saved answers, lead fields and the
 * in-chat card, the booking link, proactive opening and webhooks. Shared by the API, the OrngBot app, OrngPages'
 * Chatbot tab and the popup.
 */

const isoDateTime = z.iso.datetime({ offset: true });

/** The WHATWG URL parser, in every runtime this package runs in (no DOM or Node types here). */
declare const URL: new (input: string) => { hostname: string; username: string; password: string };

export const ASSISTANT_FEATURE_LIMITS = {
  instructionsChars: 1_500,
  starters: 4,
  starterChars: 80,
  teaserChars: 80,
  bookingLabelChars: 30,
  bookingUrlChars: 500,
  customFields: 5,
  fieldLabelChars: 40,
  selectOptions: 10,
  optionChars: 60,
  fieldValueChars: 1_000,
  formTitleChars: 40,
  pageRules: 10,
  webhooks: 3,
  savedAnswers: 500,
  savedQuestionChars: 200,
  savedAnswerChars: 2_000,
  /** Source links under one answer. */
  links: 2,
  /** "Suggest from my memory" calls a bot may make a day. */
  starterSuggestionsPerDay: 10,
} as const;

const L = ASSISTANT_FEATURE_LIMITS;

/** BF5: questions a visitor can tap under the greeting. */
export const AssistantStartersSchema = z
  .array(z.string().trim().min(3, 'At least 3 characters').max(L.starterChars))
  .max(L.starters)
  .refine((items) => new Set(items.map((item) => item.toLowerCase())).size === items.length, {
    message: 'Each question once',
  });

/** BF8: how a built-in field of the lead form is shown. */
export const LeadFieldModeSchema = z.enum(['off', 'optional', 'required']);
export type LeadFieldMode = z.infer<typeof LeadFieldModeSchema>;

export const ASSISTANT_CUSTOM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
] as const;

/** Keys a custom field can't take: the built-in fields and the form's own. */
const RESERVED_FIELD_KEYS = new Set([
  'name',
  'email',
  'phone',
  'message',
  'company',
  'visitorid',
  'conversationid',
  'shownat',
]);

/** A custom field's key, made from its label: `budget`, `pool_size`. */
export function leadFieldKey(label: string): string {
  const key = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40);
  return key || 'field';
}

export const AssistantCustomFieldSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  label: z.string().trim().min(1, 'Name the field').max(L.fieldLabelChars),
  type: z.enum(ASSISTANT_CUSTOM_FIELD_TYPES),
  options: z.array(z.string().trim().min(1).max(L.optionChars)).max(L.selectOptions).optional(),
  required: z.boolean(),
});
export type AssistantCustomField = z.infer<typeof AssistantCustomFieldSchema>;

export const AssistantLeadFormSchema = z
  .object({
    title: z.string().trim().min(1).max(L.formTitleChars),
    fields: z.object({
      name: LeadFieldModeSchema,
      email: LeadFieldModeSchema,
      phone: LeadFieldModeSchema,
      message: LeadFieldModeSchema,
    }),
    custom: z.array(AssistantCustomFieldSchema).max(L.customFields),
  })
  .superRefine((form, ctx) => {
    const { email, phone } = form.fields;
    if (email !== 'required' && phone !== 'required') {
      ctx.addIssue({
        code: 'custom',
        path: ['fields'],
        message: 'Ask for an email or a phone number, so you can reply',
      });
    }
    const keys = new Set<string>();
    form.custom.forEach((field, index) => {
      if (RESERVED_FIELD_KEYS.has(field.key) || keys.has(field.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['custom', index, 'label'],
          message: 'Use another name',
        });
      }
      keys.add(field.key);
      if (field.type === 'select' && !field.options?.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['custom', index, 'options'],
          message: 'Add at least one choice',
        });
      }
    });
  });
export type AssistantLeadForm = z.infer<typeof AssistantLeadFormSchema>;

/** Today's form: name, email and an optional message (what every bot had before BF8). */
export const DEFAULT_LEAD_FORM: AssistantLeadForm = {
  title: 'Leave a message',
  fields: { name: 'required', email: 'required', phone: 'off', message: 'optional' },
  custom: [],
};

/** BF9: the owner's booking page (https only, no user name or password in it). */
export const BookingUrlSchema = z
  .url({ protocol: /^https$/, error: 'Enter a full address starting with https://' })
  .max(L.bookingUrlChars)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return !url.username && !url.password;
      } catch {
        return false;
      }
    },
    { message: 'Enter the booking page’s address' },
  );

export const DEFAULT_BOOKING_LABEL = 'Book a time';

/** Booking pages we recognise, only to name them in settings; any https link works. */
const BOOKING_PROVIDERS: Array<[RegExp, string]> = [
  [/(^|\.)calendly\.com$/, 'Calendly'],
  [/(^|\.)cal\.com$/, 'Cal.com'],
  [/(^|\.)acuityscheduling\.com$|(^|\.)as\.me$/, 'Acuity'],
  [/(^|\.)square\.site$|(^|\.)squareup\.com$/, 'Square'],
  [/(^|\.)fresha\.com$/, 'Fresha'],
  [/(^|\.)booksy\.com$/, 'Booksy'],
  [/(^|\.)setmore\.com$/, 'Setmore'],
  [/(^|\.)calendar\.app\.google$|^calendar\.google\.com$/, 'Google Calendar'],
];

export function bookingProvider(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return BOOKING_PROVIDERS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
  } catch {
    return null;
  }
}

/** BF10: the bubble beside the launcher, and opening by itself on computers. */
export const AssistantProactiveSchema = z.object({
  on: z.boolean(),
  /** Null: the greeting, cut to fit. */
  teaser: z.string().trim().min(1).max(L.teaserChars).nullable(),
  delaySeconds: z.number().int().min(0).max(120),
  /** Also shown once the visitor scrolled this far down the page; null: the delay only. */
  scrollPercent: z.number().int().min(1).max(100).nullable(),
  autoOpenDesktop: z.boolean(),
});
export type AssistantProactive = z.infer<typeof AssistantProactiveSchema>;

/** BF0.6: on, after 8 seconds, once a day; never opens by itself. */
export const DEFAULT_PROACTIVE: AssistantProactive = {
  on: true,
  teaser: null,
  delaySeconds: 8,
  scrollPercent: null,
  autoOpenDesktop: false,
};

/** BF10.4: a different greeting, teaser or starters on pages under a path. */
export const AssistantPageRuleSchema = z.object({
  path: z
    .string()
    .trim()
    .regex(/^\/[^\s?#]{0,199}$/, 'Start with / like /pricing'),
  greeting: z.string().trim().min(1).max(200).optional(),
  teaser: z.string().trim().min(1).max(L.teaserChars).optional(),
  starters: AssistantStartersSchema.optional(),
});
export type AssistantPageRule = z.infer<typeof AssistantPageRuleSchema>;

export const AssistantPageRulesSchema = z.array(AssistantPageRuleSchema).max(L.pageRules);

/** The rule for a page: the longest matching path prefix (`/pricing` matches `/pricing` and `/pricing/pools`). */
export function pageRuleFor<T extends { path: string }>(
  rules: readonly T[],
  pathname: string,
): T | null {
  let best: T | null = null;
  for (const rule of rules) {
    const path = rule.path.replace(/\/+$/, '') || '/';
    const matches = path === '/' || pathname === path || pathname.startsWith(`${path}/`);
    if (matches && (!best || path.length > best.path.replace(/\/+$/, '').length)) best = rule;
  }
  return best;
}

/** BF6: a page an answer came from. */
export const AssistantLinkSchema = z.object({ title: z.string(), url: z.string() });
export type AssistantLink = z.infer<typeof AssistantLinkSchema>;

/** BF8.4, BF9: what the popup offers under an answer. */
export const AssistantActionSchema = z.enum(['lead', 'book']);
export type AssistantAction = z.infer<typeof AssistantActionSchema>;

/** BF7: an owner's own answer to a question, saved from Conversations, the dashboard or Memory. */
export const CreateSavedAnswerSchema = z.object({
  question: z.string().trim().min(3, 'Write the question').max(L.savedQuestionChars),
  answer: z.string().trim().min(1, 'Write the answer').max(L.savedAnswerChars),
});
export type CreateSavedAnswer = z.infer<typeof CreateSavedAnswerSchema>;

export const UpdateSavedAnswerSchema = CreateSavedAnswerSchema.partial();
export type UpdateSavedAnswer = z.infer<typeof UpdateSavedAnswerSchema>;

/** BF5.4: drafts for the starter questions; the owner edits, then saves. */
export const StarterSuggestionsSchema = z.object({ starters: z.array(z.string()) });
export type StarterSuggestions = z.infer<typeof StarterSuggestionsSchema>;

/** BF9.6: `POST /_bot/event`, counted without anything about the visitor. */
export const VisitorEventRequestSchema = z.object({ type: z.literal('book') });
export type VisitorEventRequest = z.infer<typeof VisitorEventRequestSchema>;

/** BF11: webhooks. */
export const AssistantWebhookEventSchema = z.enum(['lead.created', 'conversation.finished']);
export type AssistantWebhookEvent = z.infer<typeof AssistantWebhookEventSchema>;
export const ASSISTANT_WEBHOOK_EVENTS = AssistantWebhookEventSchema.options;

export const WebhookUrlSchema = z
  .url({ protocol: /^https$/, error: 'Enter a full address starting with https://' })
  .max(2_000);

export const AssistantWebhookSchema = z.object({
  id: z.string(),
  url: z.string(),
  events: z.array(AssistantWebhookEventSchema),
  /** The secret's first characters, to tell secrets apart (`whsec_AbCd`). */
  secretHint: z.string(),
  /** Set when it stopped after failing too often. */
  disabledAt: isoDateTime.nullable(),
  failures: z.number().int(),
  lastStatus: z.number().int().nullable(),
  lastAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
});
export type AssistantWebhook = z.infer<typeof AssistantWebhookSchema>;

/** A new webhook, or one with a new secret: the secret is shown once. */
export const CreatedAssistantWebhookSchema = AssistantWebhookSchema.extend({ secret: z.string() });
export type CreatedAssistantWebhook = z.infer<typeof CreatedAssistantWebhookSchema>;

export const CreateAssistantWebhookSchema = z.object({
  url: WebhookUrlSchema,
  events: z
    .array(AssistantWebhookEventSchema)
    .min(1, 'Pick at least one')
    .default([...ASSISTANT_WEBHOOK_EVENTS]),
});
export type CreateAssistantWebhook = z.infer<typeof CreateAssistantWebhookSchema>;

export const UpdateAssistantWebhookSchema = z.object({
  url: WebhookUrlSchema.optional(),
  events: z.array(AssistantWebhookEventSchema).min(1, 'Pick at least one').optional(),
  /** False turns a stopped webhook back on (its failures start again from 0). */
  disabled: z.boolean().optional(),
});
export type UpdateAssistantWebhook = z.infer<typeof UpdateAssistantWebhookSchema>;

export const AssistantWebhookDeliverySchema = z.object({
  id: z.string(),
  event: z.string(),
  /** The response's status; null when it didn't answer. */
  status: z.number().int().nullable(),
  ok: z.boolean(),
  ms: z.number().int().nullable(),
  error: z.string().nullable(),
  at: isoDateTime,
});
export type AssistantWebhookDelivery = z.infer<typeof AssistantWebhookDeliverySchema>;

export const AssistantWebhookListSchema = z.object({
  items: z.array(AssistantWebhookSchema),
  /** BF0.1: webhooks come with Basic and up. */
  allowed: z.boolean(),
});
export type AssistantWebhookList = z.infer<typeof AssistantWebhookListSchema>;

/** The headers on every delivery. */
export const WEBHOOK_HEADERS = {
  event: 'X-OrngBot-Event',
  delivery: 'X-OrngBot-Delivery',
  signature: 'X-OrngBot-Signature',
} as const;
