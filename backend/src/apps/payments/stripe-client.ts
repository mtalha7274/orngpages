import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * DYNAMIC-SITES-PLAN §19.2, DY4.4–DY4.6: the few Stripe calls a store makes, with the **owner's** key (never ours).
 * Plain `fetch` with form-encoded bodies, a pinned API version and a timeout; webhook signatures checked here too.
 */

export const STRIPE_API_BASE = 'https://api.stripe.com';
/** Pinned so the shapes we read don't move under us; endpoints we create get the same version. */
export const STRIPE_API_VERSION = '2024-06-20';
/** Stripe's own default for signed webhooks. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;
const TIMEOUT_MS = 10_000;

export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'StripeError';
  }

  /** The key is wrong, revoked or expired. */
  get invalidKey(): boolean {
    return this.status === 401;
  }

  /** A restricted key without the permission a call needs. */
  get missingPermission(): boolean {
    return (
      this.status === 403 || this.code === 'permission_error' || this.type === 'permission_error'
    );
  }
}

type Params = Record<string, unknown>;

/** A string, number or boolean as Stripe's form wants it. */
function scalar(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Stripe's form encoding: `a[b]=1`, `items[0][price]=2`. */
export function formEncode(params: Params, prefix = ''): string[] {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) {
      continue;
    }
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        if (item !== null && typeof item === 'object') {
          parts.push(...formEncode(item as Params, `${name}[${index}]`));
        } else {
          parts.push(
            `${encodeURIComponent(`${name}[${index}]`)}=${encodeURIComponent(scalar(item))}`,
          );
        }
      }
    } else if (typeof value === 'object') {
      parts.push(...formEncode(value as Params, name));
    } else {
      parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(scalar(value))}`);
    }
  }
  return parts;
}

export async function stripeRequest<T>(
  key: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  params: Params = {},
  options: { idempotencyKey?: string } = {},
): Promise<T> {
  const encoded = formEncode(params).join('&');
  const url = `${STRIPE_API_BASE}${path}${method === 'GET' && encoded ? `?${encoded}` : ''}`;
  let response: Response;
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${key}`,
      'Stripe-Version': STRIPE_API_VERSION,
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    };
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    response =
      method === 'POST'
        ? await fetch(url, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: encoded,
            signal,
          })
        : await fetch(url, { method, headers, signal });
  } catch (error) {
    throw new StripeError(0, 'network_error', null, `Stripe unreachable: ${String(error)}`);
  }
  const body = (await response.json().catch(() => null)) as
    (T & { error?: { type?: string; code?: string; message?: string } }) | null;
  if (!response.ok) {
    const error = body?.error;
    // Stripe's messages can echo part of the key ("Invalid API Key provided: rk_live_****abcd"); keep only the kind.
    throw new StripeError(
      response.status,
      error?.type ?? 'api_error',
      error?.code ?? null,
      `Stripe ${response.status} ${error?.type ?? ''} ${error?.code ?? ''}`.trim(),
    );
  }
  return body as T;
}

export interface StripeCheckoutSession {
  id: string;
  object: 'checkout.session';
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  currency: string | null;
  livemode: boolean;
  metadata: Record<string, string> | null;
  payment_intent: string | null;
  client_reference_id: string | null;
}

export interface StripeCharge {
  id: string;
  object: 'charge';
  refunded: boolean;
  amount_refunded: number;
  payment_intent: string | null;
  livemode: boolean;
}

export interface StripeEvent {
  id: string;
  type: string;
  livemode: boolean;
  data: { object: { id: string; object: string; metadata?: Record<string, string> | null } };
}

/**
 * Checks a `Stripe-Signature` header against the raw body: an HMAC-SHA256 of `<t>.<body>` with the endpoint's signing
 * secret, and a timestamp within the tolerance (so an old, captured event can't be replayed later).
 */
export function verifyStripeSignature(
  payload: string,
  header: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS,
): 'ok' | 'bad_signature' | 'too_old' {
  if (!header) {
    return 'bad_signature';
  }
  const parts = header
    .split(',')
    .map((part) => part.trim().split('=') as [string, string | undefined]);
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value ?? '');
  if (!Number.isInteger(timestamp) || signatures.length === 0) {
    return 'bad_signature';
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`, 'utf8').digest();
  const matches = signatures.some((signature) => {
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matches) {
    return 'bad_signature';
  }
  return Math.abs(nowSeconds - timestamp) > toleranceSeconds ? 'too_old' : 'ok';
}

/** For tests and the manual run: a header Stripe would send for this body. */
export function signStripePayload(payload: string, secret: string, timestamp: number): string {
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}
