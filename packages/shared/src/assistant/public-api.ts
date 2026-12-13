import { z } from 'zod';
import { ORNGBOT_ALLOWED_DOMAINS } from './limits';

/**
 * OrngBot's public API (`/api/v1/public/…`, `Authorization: Bearer obk_…`) as OrngPages' Chatbot tab uses it: the
 * fields its client reads, and the requests it sends. OrngBot answers with more; those are ignored here. OrngBot's own
 * schemas (hosted) are checked against these, so the API can't drift away from what this side reads.
 */

const isoDateTime = z.iso.datetime({ offset: true });

/** What a key may do. `bots` lists and makes bots and changes their settings; only a key that reaches every bot has it. */
export const ApiKeyScopeSchema = z.enum(['memory', 'answers', 'conversations', 'bots']);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;
export const API_KEY_SCOPES = ApiKeyScopeSchema.options;

/** Whether a bot answers (`on`), or why it takes messages instead. */
export const PublicBotStatusSchema = z.enum([
  'on',
  'paused',
  'out_of_credits',
  'daily_cap',
  'empty',
  'off',
  /** Over the account's plan's bots. */
  'plan_paused',
]);
export type PublicBotStatus = z.infer<typeof PublicBotStatusSchema>;

/** `GET /bots/{id}` (and the bot `POST /bots`, `PATCH /bots/{id}` and `GET /bots` answer with), as read here. */
export const PublicBotSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The id the bot's embed line carries. */
  publicId: z.string(),
  status: PublicBotStatusSchema,
  /** The embed line: where the popup loads from. */
  scriptTag: z.string(),
  logoUrl: z.string().nullable(),
  /** The sites the popup runs on (only for a key with the `bots` scope; absent from an older OrngBot). */
  allowedDomains: z.array(z.string()).optional(),
  /** The bot's account has no OrngBot plan in force, so it answers only in OrngBot's test chat (with `plan_paused`;
   * absent from an older OrngBot). */
  needsPlan: z.boolean().optional(),
});
export type PublicBot = z.infer<typeof PublicBotSchema>;

/** `POST /bots`. */
export const CreatePublicBotSchema = z.object({
  businessName: z.string().trim().min(1).max(80),
});
export type CreatePublicBot = z.infer<typeof CreatePublicBotSchema>;

/** `PATCH /bots/{id}`: the settings this side changes. */
export const UpdateAssistantSettingsSchema = z
  .object({ allowedDomains: z.array(z.string()).max(ORNGBOT_ALLOWED_DOMAINS) })
  .partial();
export type UpdateAssistantSettings = z.infer<typeof UpdateAssistantSettingsSchema>;

/** `PUT /bots/{id}/sources/external/{externalId}`: one of the platform's own pages. */
export const PutExternalSourceSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** `text` is read as is; `html` has its menus and scripts removed first. */
  format: z.enum(['text', 'html']).default('text'),
  content: z.string().trim().min(1).max(500_000),
  /** The page's address. */
  url: z
    .url({ protocol: /^https?$/ })
    .max(2_000)
    .optional(),
});
export type PutExternalSource = z.infer<typeof PutExternalSourceSchema>;

/** A source of the bot's memory, as read here: the platform's own pages carry the `externalId` it gave them. */
export const AssistantSourceSchema = z.object({
  id: z.string(),
  externalId: z.string().nullable(),
});
export type AssistantSource = z.infer<typeof AssistantSourceSchema>;

/** `GET /bots/{id}/sources`. */
export const AssistantSourceListSchema = z.object({
  items: z.array(AssistantSourceSchema),
});
export type AssistantSourceList = z.infer<typeof AssistantSourceListSchema>;

/** A lead in `GET /bots/{id}/leads`, as read here. */
export const AssistantLeadSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** BF8: null for a lead that left only a phone number. */
  email: z.string().nullable(),
  /** BF8: absent from an older OrngBot. */
  phone: z.string().nullable().optional(),
  fields: z.array(z.object({ key: z.string(), label: z.string(), value: z.string() })).optional(),
  message: z.string(),
  createdAt: isoDateTime,
});
export type AssistantLead = z.infer<typeof AssistantLeadSchema>;
