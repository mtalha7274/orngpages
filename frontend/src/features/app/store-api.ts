import type {
  CardStatus,
  OrderStatus,
  OrderStatusUpdate,
  OrdersPage,
  OwnerOrder,
  StoreOverview,
  StoreSettingsUpdate,
} from '@repo/shared/app';
import { infiniteQueryOptions, keepPreviousData, queryOptions } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiRequest, refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';
import { appKeys, type DataEnv } from './api';

/** DYNAMIC-SITES-PLAN DY3.9–3.11: the store's settings and orders. */
const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/app/store`;

export const storeKeys = {
  overview: (projectId: string) => [...appKeys.all(projectId), 'store'] as const,
  orders: (
    projectId: string,
    status: OrderStatus | 'ALL',
    search: string,
    dataEnv: DataEnv = 'live',
  ) => [...appKeys.all(projectId), 'store', 'orders', dataEnv, status, search] as const,
  order: (projectId: string, orderId: string, dataEnv: DataEnv = 'live') =>
    [...appKeys.all(projectId), 'store', 'order', dataEnv, orderId] as const,
};

export function storeOverviewQuery(projectId: string, enabled = true) {
  return queryOptions({
    queryKey: storeKeys.overview(projectId),
    queryFn: ({ signal }) => apiRequest<StoreOverview>(base(projectId), { signal }),
    enabled,
    staleTime: 30_000,
    // New orders arrive while the owner looks; the badge keeps up without a reload.
    refetchInterval: 60_000,
  });
}

export function ordersQuery(projectId: string, status: OrderStatus | 'ALL', search = '') {
  return infiniteQueryOptions({
    queryKey: storeKeys.orders(projectId, status, search),
    initialPageParam: '',
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams();
      if (status !== 'ALL') {
        params.set('status', status);
      }
      if (search) {
        params.set('search', search);
      }
      if (pageParam) {
        params.set('cursor', pageParam);
      }
      return apiRequest<OrdersPage>(`${base(projectId)}/orders?${params}`, { signal });
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 60_000,
  });
}

export function orderPageQuery(
  projectId: string,
  status: OrderStatus | 'ALL',
  search: string,
  limit: number,
  offset: number,
  dataEnv: DataEnv = 'live',
) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status !== 'ALL') params.set('status', status);
  if (search) params.set('search', search);
  if (dataEnv === 'preview') params.set('env', dataEnv);
  return queryOptions({
    queryKey: [...storeKeys.orders(projectId, status, search, dataEnv), { limit, offset }],
    queryFn: ({ signal }) =>
      apiRequest<OrdersPage>(`${base(projectId)}/orders?${params}`, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

/** `?env=preview` for the preview's test orders; nothing for the live site's. */
const envParam = (dataEnv: DataEnv) => (dataEnv === 'preview' ? '?env=preview' : '');

export function orderQuery(projectId: string, orderId: string | null, dataEnv: DataEnv = 'live') {
  return queryOptions({
    queryKey: storeKeys.order(projectId, orderId ?? '', dataEnv),
    queryFn: ({ signal }) =>
      apiRequest<OwnerOrder>(
        `${base(projectId)}/orders/${encodeURIComponent(orderId!)}${envParam(dataEnv)}`,
        { signal },
      ),
    enabled: Boolean(orderId),
  });
}

export function setOrderStatus(
  projectId: string,
  orderId: string,
  body: OrderStatusUpdate,
  dataEnv: DataEnv = 'live',
) {
  return apiRequest<OwnerOrder>(
    `${base(projectId)}/orders/${encodeURIComponent(orderId)}/status${envParam(dataEnv)}`,
    { method: 'POST', body },
  );
}

/** STORE-RETURN-PLAN SR8.3: the owner got paid for a cash, bank transfer or own-method order. */
export function markOrderPaid(projectId: string, orderId: string, dataEnv: DataEnv = 'live') {
  return apiRequest<OwnerOrder>(
    `${base(projectId)}/orders/${encodeURIComponent(orderId)}/paid${envParam(dataEnv)}`,
    { method: 'POST' },
  );
}

export function saveStoreSettings(projectId: string, body: StoreSettingsUpdate) {
  return apiRequest<StoreOverview>(`${base(projectId)}/settings`, { method: 'PUT', body });
}

/** DY4.3: card payments. The key only ever goes up; only its hint comes back. */
export function connectCard(projectId: string, key: string) {
  return apiRequest<CardStatus>(`${base(projectId)}/card`, { method: 'PUT', body: { key } });
}

/** STORE-LEGAL-REVIEW §3: the link to Stripe's page where the owner approves our Stripe App ("Connect Stripe"). */
export function startStripeApp(projectId: string) {
  return apiRequest<{ url: string }>(`${base(projectId)}/card/stripe-app`, { method: 'POST' });
}

export function setCardWebhookSecret(projectId: string, secret: string) {
  return apiRequest<CardStatus>(`${base(projectId)}/card/webhook-secret`, {
    method: 'PUT',
    body: { secret },
  });
}

export function disconnectCard(projectId: string) {
  return apiRequest<CardStatus>(`${base(projectId)}/card`, { method: 'DELETE' });
}

/** The filtered orders as a CSV download (authenticated, so not a plain link). */
export async function downloadOrdersCsv(
  projectId: string,
  status: OrderStatus | 'ALL',
): Promise<void> {
  const url = new URL(
    `${env.VITE_API_BASE_URL}${base(projectId)}/orders.csv${status === 'ALL' ? '' : `?status=${status}`}`,
    window.location.origin,
  );
  const send = () =>
    fetch(url, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` },
    });
  let response = await send();
  if (response.status === 401 && (await refreshAccessToken())) {
    response = await send();
  }
  if (!response.ok) {
    throw new Error("The export didn't download. Try again.");
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = `orders${status === 'ALL' ? '' : `-${status.toLowerCase()}`}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
