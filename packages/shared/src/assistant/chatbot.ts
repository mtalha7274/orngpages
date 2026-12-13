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

/** OC2.3: one bot the project's key reaches, as the Chatbot tab's picker shows it. */
export const ChatbotBotSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Whether it answers now, in OrngBot's words. */
  status: PublicBotStatusSchema,
  /** Its account has no OrngBot plan in force. */
  needsPlan: z.boolean(),
  /** The owner's other projects that use this bot. */
  alsoOn: z.array(z.string()),
});
export type ChatbotBot = z.infer<typeof ChatbotBotSchema>;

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
  /** The bots the key reaches, the connected one included, so the owner can pick or switch (empty when OrngBot didn't
   * answer). */
  bots: z.array(ChatbotBotSchema),
  /** The key may make a bot (it reaches every bot and has `bots`). */
  canMakeBots: z.boolean(),
  /** The connected bot's account has no OrngBot plan in force: it answers only in OrngBot's test chat. */
  needsPlan: z.boolean(),
  /** OrngBot's plans page. */
  plansUrl: z.string(),
  /** The site's pages are on their way to the bot (a sync queued or running after a publish, a pick or a switch). */
  learning: z.boolean(),
});
export type ProjectChatbot = z.infer<typeof ProjectChatbotSchema>;

export const UpdateProjectChatbotSchema = z.object({ showPopup: z.boolean() });
export type UpdateProjectChatbot = z.infer<typeof UpdateProjectChatbotSchema>;

/** OC2.3, OC2.13: the bot this project uses, of those the key reaches (picked or switched); null makes a new one. */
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
