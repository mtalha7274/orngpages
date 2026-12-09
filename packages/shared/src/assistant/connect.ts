import { z } from 'zod';
import { ApiKeyScopeSchema } from './public-api';

/**
 * ORNGBOT-CONNECT-PLAN (OC1): "Connect with OrngBot", the sign-in other platforms use to get an OrngBot API key for an
 * owner. OAuth 2.1 authorization code with PKCE (S256), public clients registered dynamically (RFC 7591); the access
 * token is an ordinary `obk_` key, limited to what the owner chose on the approval page.
 */

export const ORNGBOT_CONNECT = {
  /** How long the approval page stays open after the platform sent the owner. */
  requestTtlS: 30 * 60,
  /** How long the one-time code is good for. */
  codeTtlS: 60,
  /** OC1.4: bots the owner may limit a key to, as on the Developers page. */
  maxBots: 25,
} as const;

/** The approval page's address part: `/connect/<id>` (24 random bytes, base64url). */
export const CONNECT_REQUEST_ID = /^[A-Za-z0-9_-]{32}$/;

/** OC1.3: what the approval page shows for a request. */
export const ConnectRequestViewSchema = z.object({
  app: z.object({
    name: z.string(),
    /** Where the owner goes back to: the host of the platform's return address. */
    host: z.string(),
    /** The platform's own address, when it gave one. */
    url: z.string().nullable(),
  }),
  /** OC1.9: what the platform uses the key for (`key_label`, like a project's name); null when it gave none. */
  label: z.string().nullable(),
  /** What the platform asked for; the page ticks these. */
  scopes: z.array(ApiKeyScopeSchema),
  /** The account's own bots, to limit the key to some of them. */
  bots: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type ConnectRequestView = z.infer<typeof ConnectRequestViewSchema>;

/** OC1.4: the owner's answer. Approving names what the key may do: scopes, and every bot (null) or chosen ones. */
export const ConnectDecisionSchema = z
  .object({
    approve: z.boolean(),
    scopes: z.array(ApiKeyScopeSchema).min(1, 'Pick at least one').optional(),
    botIds: z.array(z.uuid()).min(1).max(ORNGBOT_CONNECT.maxBots).nullable().optional(),
  })
  .refine((decision) => !decision.approve || decision.scopes !== undefined, {
    path: ['scopes'],
    message: 'Pick at least one',
  })
  .refine((decision) => !(decision.botIds && decision.scopes?.includes('bots')), {
    path: ['scopes'],
    message: "A key limited to chosen bots can't make bots",
  });
export type ConnectDecision = z.infer<typeof ConnectDecisionSchema>;

/** Where the browser goes next: the platform's return address with the code, or with `access_denied`. */
export const ConnectDecisionResultSchema = z.object({ redirect: z.string() });
export type ConnectDecisionResult = z.infer<typeof ConnectDecisionResultSchema>;

/** OC1.5: the token endpoint's answer. `access_token` is the new `obk_` key; `key_id` names it in the public API. */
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
