/**
 * DYNAMIC-SITES-PLAN §19.2, DY4.5–DY4.6: what the internet-facing `apps` process asks the worker to do with an owner's
 * Stripe key (queue `payments`). `apps` never holds the master key or reads `site_secrets`; it adds a job and waits for
 * the answer.
 */

export const PAYMENT_JOBS = {
  /** Create the Stripe Checkout Session for a card order that already holds its stock. */
  checkout: 'checkout',
  /** The buyer came back from Stripe without paying: expire the session and release the stock. */
  release: 'release',
  /** A webhook from the owner's Stripe: verify, re-fetch, apply. */
  webhook: 'webhook',
  /** Every 5 minutes: card orders whose hold ran out without a webhook. */
  sweep: 'sweep-reservations',
} as const;

export interface CheckoutJob {
  projectId: string;
  orderId: string;
  /** The host the buyer is on, for Stripe's return links. */
  host: string;
}

export interface CheckoutResult {
  url: string;
}

export interface ReleaseJob {
  projectId: string;
  orderId: string;
}

export interface WebhookJob {
  projectId: string;
  /** The raw body, exactly as Stripe signed it. */
  payload: string;
  signature: string | undefined;
}

export interface WebhookResult {
  /** What to answer Stripe: 200 handled or ignored, 400 refused (bad signature, wrong site). */
  status: 200 | 400;
  reason: string;
}

/** Why a card order that never got paid was closed; the order page says nothing was charged. */
export const PAYMENT_CANCEL_REASONS = new Set([
  'payment_expired',
  'payment_failed',
  'payment_released',
]);
