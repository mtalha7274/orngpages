import { type NotificationList, NotificationListSchema } from '@repo/shared/contacts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

export function getNotifications(signal?: AbortSignal): Promise<NotificationList> {
  return apiRequest('/notifications', {
    schema: NotificationListSchema,
    alwaysValidate: true,
    signal,
  });
}

export function notificationsQuery() {
  return queryOptions({
    queryKey: queryKeys.notifications(),
    queryFn: ({ signal }) => getNotifications(signal),
  });
}

export function markNotificationRead(notificationId: string): Promise<void> {
  return apiRequest(`/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'POST',
  });
}

export function markAllNotificationsRead(): Promise<void> {
  return apiRequest('/notifications/read-all', { method: 'POST' });
}
