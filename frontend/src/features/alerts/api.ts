import {
  type AlertSettings,
  AlertSettingsResponseSchema,
  type PushSubscriptionRequest,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

export const alertsKey = ['me', 'alerts'] as const;

/** EXPERIENCE-PLAN U5.3/U5.4/U8.4: where form-message and order alerts go. */
export function alertsQuery() {
  return queryOptions({
    queryKey: alertsKey,
    queryFn: ({ signal }) =>
      apiRequest('/me/alerts', { schema: AlertSettingsResponseSchema, signal }),
  });
}

export function updateAlerts(body: AlertSettings) {
  return apiRequest('/me/alerts', { method: 'PUT', body, schema: AlertSettingsResponseSchema });
}

export function savePushSubscription(body: PushSubscriptionRequest) {
  return apiRequest('/me/push-subscriptions', { method: 'POST', body });
}

export function deletePushSubscription(endpoint: string) {
  return apiRequest('/me/push-subscriptions', { method: 'DELETE', body: { endpoint } });
}
