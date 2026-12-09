import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { stripeRequest } from './stripe-client';

/**
 * STORE-LEGAL-REVIEW §3: owners connect their Stripe through our Stripe App with OAuth 2.0, as Stripe asks of a central
 * service, instead of pasting a restricted key (still there as the fallback). The owner approves the app on Stripe's
 * own page; Stripe sends them back with a one-time code, which we swap for an access token (one hour) and a refresh
 * token (a year, renewed on every use), both stored encrypted like a key. Money still goes straight to the owner.
 * https://docs.stripe.com/stripe-apps/api-authentication/oauth
 */

export interface StripeAppConfig {
  clientId: string;
  /** Our own account's secret key: swaps codes and refresh tokens. Never an owner's. */
  secretKey: string;
  webhookSecret: string;
  authorizeUrl: string;
}

/** What `/v1/oauth/token` answers, for a code or a refresh token. */
export interface StripeAppTokens {
  access_token: string;
  refresh_token: string;
  stripe_user_id: string;
  livemode: boolean;
}

/** Access tokens last an hour; renewed a little early so a call never starts with one about to lapse. */
export const ACCESS_TOKEN_MS = 60 * 60_000;
export const REFRESH_EARLY_MS = 5 * 60_000;
/** How long the owner has on Stripe's page before the link we sent them stops working. */
const STATE_TTL_MS = 30 * 60_000;

/** The callback and webhook routes, under the API's own address (both must be in the app's manifest). */
export const STRIPE_APP_CALLBACK_PATH = '/api/v1/stripe-app/callback';
export const STRIPE_APP_WEBHOOK_PATH = '/api/v1/stripe-app/webhook';

const sign = (secret: string, body: string) =>
  createHmac('sha256', `stripe-app-state:${secret}`).update(body).digest('base64url');

/** The `state` Stripe hands back: which project and owner started it, until when, signed so it can't be forged. */
export function signState(
  secret: string,
  { projectId, userId }: { projectId: string; userId: string },
  now = Date.now(),
): string {
  const body = [projectId, userId, now + STATE_TTL_MS, randomBytes(9).toString('base64url')].join(
    '.',
  );
  return `${body}.${sign(secret, body)}`;
}

/** The project and owner a returned `state` was made for; null when it was changed or has run out. */
export function readState(
  secret: string,
  state: string,
  now = Date.now(),
): { projectId: string; userId: string } | null {
  const parts = state.split('.');
  if (parts.length !== 5) {
    return null;
  }
  const [projectId, userId, expires, , signature] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  const expected = Buffer.from(sign(secret, parts.slice(0, 4).join('.')));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  return Number(expires) > now ? { projectId, userId } : null;
}

/** Stripe's page where the owner approves the app (and can make a Stripe account first). */
export function installUrl(config: StripeAppConfig, redirectUri: string, state: string): string {
  const url = new URL(config.authorizeUrl);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

/** The one-time code from the callback (valid five minutes) for the owner's tokens. */
export function exchangeCode(config: StripeAppConfig, code: string): Promise<StripeAppTokens> {
  return stripeRequest<StripeAppTokens>(config.secretKey, 'POST', '/v1/oauth/token', {
    grant_type: 'authorization_code',
    code,
  });
}

/** A fresh access token. The refresh token rolls too: the old one stops working, so the new one must be saved. */
export function refreshTokens(
  config: StripeAppConfig,
  refreshToken: string,
): Promise<StripeAppTokens> {
  return stripeRequest<StripeAppTokens>(config.secretKey, 'POST', '/v1/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
}
