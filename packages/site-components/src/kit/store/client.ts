import type {
  PlaceOrderRequest,
  PlaceOrderResponse,
  PublicOrder,
  Quote,
  QuoteRequest,
  StoreErrorBody,
  StoreErrorCode,
  StoreInfo,
} from '@repo/shared/app';
import { formatMoney } from '../money';

/**
 * DY3.3–3.5: the store islands' calls to the site's own `/_api/v1/store` (same origin: no CORS, no keys; the page's CSP
 * allows only `connect-src 'self'`). Types only from `@repo/shared/app`, so the islands bundle carries no zod.
 */

export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode | 'NETWORK',
    message: string,
    readonly quote?: Quote,
  ) {
    super(message);
    this.name = 'StoreError';
  }
}

const BASE = '/_api/v1/store';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new StoreError(
      'NETWORK',
      "We couldn't reach the store. Check your connection and try again.",
    );
  }
  const body = (await response.json().catch(() => null)) as (T & Partial<StoreErrorBody>) | null;
  if (!response.ok) {
    const error = body?.error;
    if (response.status === 404 && !error) {
      throw new StoreError('NOT_FOUND', 'Ordering works once this site is published.');
    }
    throw new StoreError(
      error?.code ?? 'NETWORK',
      error?.message ?? 'Something went wrong. Please try again.',
      error?.details?.quote,
    );
  }
  return body as T;
}

export const storeApi = {
  info: () => call<StoreInfo>(''),
  quote: (request: QuoteRequest) =>
    call<Quote>('/quote', { method: 'POST', body: JSON.stringify(request) }),
  placeOrder: (request: PlaceOrderRequest) =>
    call<PlaceOrderResponse>('/orders', { method: 'POST', body: JSON.stringify(request) }),
  order: (id: string, token: string) =>
    call<PublicOrder>(`/orders/${encodeURIComponent(id)}?t=${encodeURIComponent(token)}`),
  resend: (id: string) =>
    call<{ ok: true }>(`/orders/${encodeURIComponent(id)}/resend`, { method: 'POST', body: '{}' }),
  release: (id: string, token: string) =>
    call<{ ok: true }>(`/orders/${encodeURIComponent(id)}/release`, {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  confirm: (id: string, token: string) =>
    call<PublicOrder>(`/orders/${encodeURIComponent(id)}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
};

export function moneyFormatter(currency: string, locale: string): (cents: number) => string {
  return (cents) => formatMoney(cents, currency, locale);
}
