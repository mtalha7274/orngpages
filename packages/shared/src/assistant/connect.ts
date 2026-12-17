import { z } from 'zod';

/**
 * ORNGBOT-CONNECT-PLAN (OC1): "Connect with OrngBot", the sign-in a platform uses to get an OrngBot API key for an
 * owner (OAuth 2.1 with PKCE). The token endpoint's answer: `access_token` is an ordinary `kyb_` key, limited to what
 * the owner chose; `key_id` names it in the public API.
 */
export const ConnectTokenSchema = z.object({
  access_token: z.string(),
  token_type: z.literal('Bearer'),
  /** The scopes granted, space-separated (RFC 6749 §5.1). */
  scope: z.string(),
  key_id: z.string(),
  /** The bots the key is limited to; null reaches every bot of the account, now and later. */
  bot_ids: z.array(z.string()).nullable(),
});
export type ConnectToken = z.infer<typeof ConnectTokenSchema>;
