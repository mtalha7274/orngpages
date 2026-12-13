import { z } from 'zod';
import { ApiKeyScopeSchema, PublicBotStatusSchema } from './public-api';

const isoDateTime = z.iso.datetime({ offset: true });

/** ORNGBOT-CONNECT-PLAN OC2: a project's connection to OrngBot, and why it isn't working when it isn't. */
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
