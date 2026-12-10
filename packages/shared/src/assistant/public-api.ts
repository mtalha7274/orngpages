import { z } from 'zod';
import {
  AssistantLeadFormSchema,
  AssistantPageRulesSchema,
  AssistantProactiveSchema,
  ASSISTANT_FEATURE_LIMITS,
} from './features';
import { AssistantModelSchema } from './models';

/**
 * ORNGBOT-APP-PLAN section 5 (BA6): OrngBot's public API. Platforms keep a secret key on their server
 * (`Authorization: Bearer obk_…`) and call `/api/v1/public/…`; the popup in browsers still uses the bot's public id.
 * OrngPages integrates OrngBot through this same API (section 7).
 */

const isoDateTime = z.iso.datetime({ offset: true });

/**
 * What a key may do. `bots` lists and makes bots and changes their settings (ORNGBOT-APP-PLAN BA15.2); only a key that
 * reaches every bot can have it. New keys get all four by default.
 */
export const ApiKeyScopeSchema = z.enum(['memory', 'answers', 'conversations', 'bots']);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;
export const API_KEY_SCOPES = ApiKeyScopeSchema.options;

export const API_KEY_LIMITS = {
  /** BA15.2: keys belong to the account. ORNGBOT-CONNECT-PLAN OC2.11 (you, 2026-12-09): 100, not 20, as each project
   * a platform connects holds its own key (hand-made and connected keys share the count). */
  perAccount: 100,
  /** Bots made through the API, an hour per account. */
  botsCreatedPerHour: 10,
  /** Requests a minute per key (SECURITY-FIXES-PLAN SF8.2: answers 300). */
  answersPerMinute: 300,
  otherPerMinute: 120,
  /** How long a response is kept for its `Idempotency-Key`. */
  idempotencyHours: 24,
  /** External sources (a platform's own pages) per bot, on top of the owner's pasted text. */
  externalSources: 300,
} as const;

/** `obk_live_` in production, `obk_test_` elsewhere, then 32 random characters. */
export const API_KEY_PATTERN = /^obk_(live|test)_[A-Za-z0-9]{32}$/;

export const ApiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  scopes: z.array(ApiKeyScopeSchema),
  /** The bots it's limited to; null reaches every bot of the account, now and later. */
  botIds: z.array(z.string()).nullable(),
  /** The first characters, to tell keys apart (`obk_live_AbCd`). */
  prefix: z.string(),
  createdAt: isoDateTime,
  lastUsedAt: isoDateTime.nullable(),
  /** ORNGBOT-CONNECT-PLAN OC1.7: the platform that got this key through "Connect with OrngBot"; null for one made here. */
  app: z.string().nullable().optional(),
});
export type ApiKey = z.infer<typeof ApiKeySchema>;

export const CreateApiKeySchema = z
  .object({
    name: z.string().trim().min(1, 'Name the key').max(80),
    scopes: z
      .array(ApiKeyScopeSchema)
      .min(1, 'Pick at least one')
      .default([...API_KEY_SCOPES]),
    /** Limit the key to these bots; leave out (or null) for every bot. */
    botIds: z.array(z.uuid()).min(1, 'Pick at least one bot').max(25).nullable().optional(),
  })
  .refine((key) => !(key.botIds && key.scopes.includes('bots')), {
    path: ['scopes'],
    message: "A key limited to chosen bots can't make bots",
  });
export type CreateApiKey = z.infer<typeof CreateApiKeySchema>;

/** The new key, shown once. */
export const CreatedApiKeySchema = ApiKeySchema.extend({ key: z.string() });
export type CreatedApiKey = z.infer<typeof CreatedApiKeySchema>;

/** `GET /public/bot`: `on`, or why it takes messages instead of answering. */
export const PublicBotStatusSchema = z.enum([
  'on',
  'paused',
  'out_of_credits',
  'daily_cap',
  'empty',
  'off',
  /** BP0.8: over the account's plan's bots. */
  'plan_paused',
]);
export type PublicBotStatus = z.infer<typeof PublicBotStatusSchema>;

export const PublicBotSchema = z.object({
  /** Use it (or the public id) in `/bots/{botId}/…`. */
  id: z.string(),
  name: z.string(),
  businessName: z.string(),
  publicId: z.string(),
  status: PublicBotStatusSchema,
  /** The line that adds the popup to a website. */
  scriptTag: z.string(),
  /** The popup's look, for a platform that shows and edits it in its own product. */
  greeting: z.string(),
  accentColor: z.string().nullable(),
  position: z.enum(['right', 'left']),
  paused: z.boolean(),
  logoUrl: z.string().nullable(),
  /** The websites the popup may run on (a domain also allows its subdomains); `allowedDomains` in `PATCH /bots/{id}`.
   * Older OrngBot servers leave it out. */
  allowedDomains: z.array(z.string()).optional(),
  /** BA22: the model it answers with (`GET /models` lists the choices). */
  model: AssistantModelSchema,
  /** SECURITY-FIXES-PLAN SF8.3: answers a popup visitor who passed the human check may get, a minute and a day. */
  verifiedPerMinute: z.number().int(),
  verifiedPerDay: z.number().int(),
  /** SF9.3: the privacy page linked under the popup's message form. */
  privacyUrl: z.string().nullable(),
  /** ORNGBOT-FEATURES-PLAN: instructions, starters, links, the lead form, booking and the teaser (BF4 to BF10). */
  instructions: z.string().nullable().optional(),
  starters: z.array(z.string()).optional(),
  showSources: z.boolean().optional(),
  leadForm: AssistantLeadFormSchema.optional(),
  askForDetails: z.boolean().optional(),
  bookingUrl: z.string().nullable().optional(),
  bookingLabel: z.string().optional(),
  proactive: AssistantProactiveSchema.optional(),
  pageRules: AssistantPageRulesSchema.optional(),
});
export type PublicBot = z.infer<typeof PublicBotSchema>;

/** `GET /key`: who the key is, so a platform can tell what it may do (BA15.2). */
export const PublicKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(ApiKeyScopeSchema),
  botIds: z.array(z.string()).nullable(),
  /** The account's bots and how many its plan allows. */
  botCount: z.number().int(),
  botLimit: z.number().int(),
});
export type PublicKey = z.infer<typeof PublicKeySchema>;

/** `POST /bots`: a new bot for a business; the name and greeting follow from the business name unless given. */
export const CreatePublicBotSchema = z.object({
  businessName: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(60).optional(),
  greeting: z.string().trim().min(1).max(200).optional(),
  model: AssistantModelSchema.optional(),
});
export type CreatePublicBot = z.infer<typeof CreatePublicBotSchema>;

/** A platform's own id for a page or record: letters, digits and `:_./-`, so `orngpages:<project>:/about` fits. */
export const ExternalIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9:_./-]+$/, 'Use letters, digits and : _ . / -');

export const PutExternalSourceSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** `text` is read as is; `html` has its menus and scripts removed first. */
  format: z.enum(['text', 'html']).default('text'),
  content: z.string().trim().min(1).max(500_000),
  /** The page's address, shown to the owner and used for "where chats start". */
  url: z
    .url({ protocol: /^https?$/ })
    .max(2_000)
    .optional(),
});
export type PutExternalSource = z.infer<typeof PutExternalSourceSchema>;

export const PublicAnswerRequestSchema = z.object({
  question: z.string().trim().min(1).max(500),
  conversationId: z.string().uuid().nullable().optional(),
  /** The platform's own id for the person asking, so their questions share a conversation. */
  visitorRef: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,48}$/)
    .optional(),
});
export type PublicAnswerRequest = z.infer<typeof PublicAnswerRequestSchema>;

export const PublicAnswerSchema = z.object({
  answer: z.string(),
  conversationId: z.string(),
  /** The answer wasn't in the bot's memory: show a "leave your details" form. */
  noAnswer: z.boolean(),
  outcome: z.enum(['answered', 'no_answer', 'limited', 'error']),
  /** What this answer cost, in credits. */
  credits: z.number(),
});
export type PublicAnswer = z.infer<typeof PublicAnswerSchema>;

export const PublicLeadRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  /** ORNGBOT-FEATURES-PLAN BF8. */
  phone: z.string().trim().max(30).optional(),
  fields: z
    .array(
      z.object({
        key: z.string().max(40),
        label: z.string().max(ASSISTANT_FEATURE_LIMITS.fieldLabelChars),
        value: z.string().max(ASSISTANT_FEATURE_LIMITS.fieldValueChars),
      }),
    )
    .max(ASSISTANT_FEATURE_LIMITS.customFields)
    .optional(),
  message: z.string().trim().max(2_000).default(''),
  conversationId: z.string().uuid().nullable().optional(),
  visitorRef: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,48}$/)
    .optional(),
});
export type PublicLeadRequest = z.infer<typeof PublicLeadRequestSchema>;

/** The conversation's visitor id for a request made through the API. */
export function apiVisitorId(visitorRef: string | undefined): string {
  return `api_${visitorRef ?? 'anonymous'}`;
}

/**
 * ORNGBOT-APP-PLAN section 7 (BA7): an OrngPages project connected to OrngBot with an owner's key. ORNGBOT-CONNECT-PLAN
 * OC2.3: `pick_bot` while the key reaches several bots and the owner hasn't picked one.
 */
export const OrngBotIntegrationStatusSchema = z.enum([
  'ok',
  'key_invalid',
  'bot_gone',
  'error',
  'pick_bot',
  /** ORNGBOT-CONNECT-PLAN OC2.12: the OrngBot account is suspended. Read from OrngBot each time, never stored. */
  'suspended',
]);
export type OrngBotIntegrationStatus = z.infer<typeof OrngBotIntegrationStatusSchema>;

/**
 * ORNGBOT-CONNECT-PLAN OC2.4: a project's Chatbot tab. The bot lives in the owner's OrngBot account; OrngPages keeps
 * the key the owner approved, shows the popup on the site, sends it the published pages and copies its leads.
 */
export const ProjectChatbotSchema = z.object({
  /** This server can connect projects to OrngBot. */
  available: z.boolean(),
  connected: z.boolean(),
  botId: z.string().nullable(),
  botName: z.string().nullable(),
  showPopup: z.boolean(),
  /** Why the bot isn't answering, in OrngBot's words (`out_of_credits`, `daily_cap`, `empty`...); null when it is. */
  botStatus: PublicBotStatusSchema.nullable(),
  status: OrngBotIntegrationStatusSchema.nullable(),
  lastSyncAt: isoDateTime.nullable(),
  lastError: z.string().nullable(),
  /** The bot in the OrngBot app (its bots list before one is picked). */
  openUrl: z.string(),
  /** What the key may do, as the owner chose on OrngBot. */
  scopes: z.array(ApiKeyScopeSchema),
  /** While `status` is `pick_bot`: the bots the key reaches. */
  bots: z.array(z.object({ id: z.string(), name: z.string() })),
  /** The key may make a bot (it reaches every bot and has `bots`). */
  canMakeBots: z.boolean(),
});
export type ProjectChatbot = z.infer<typeof ProjectChatbotSchema>;

export const UpdateProjectChatbotSchema = z.object({ showPopup: z.boolean() });
export type UpdateProjectChatbot = z.infer<typeof UpdateProjectChatbotSchema>;

/** OC2.3: the bot this project uses, of those the key reaches; null makes a new one for the business. */
export const PickChatbotBotSchema = z.object({ botId: z.uuid().nullable() });
export type PickChatbotBot = z.infer<typeof PickChatbotBotSchema>;

/** OC2.2: OrngBot's approval page for this project. */
export const ChatbotConnectStartSchema = z.object({ url: z.string() });
export type ChatbotConnectStart = z.infer<typeof ChatbotConnectStartSchema>;

/** OC2.2: the callback page hands back what OrngBot sent; the answer names the project to open. */
export const ChatbotConnectFinishSchema = z.object({
  code: z.string().min(1).max(200).optional(),
  state: z.string().min(1).max(200),
  error: z.string().max(100).optional(),
  /** OC2.12: who sent the answer (RFC 9207); it must be OrngBot's issuer. */
  iss: z.string().max(500).optional(),
});
export type ChatbotConnectFinish = z.infer<typeof ChatbotConnectFinishSchema>;
export const ChatbotConnectResultSchema = z.object({
  projectId: z.string(),
  connected: z.boolean(),
});
export type ChatbotConnectResult = z.infer<typeof ChatbotConnectResultSchema>;
