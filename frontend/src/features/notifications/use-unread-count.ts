import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/auth-store';
import { notificationsQuery } from './api';

/** Unread notification count, `0` for anonymous visitors. */
export function useUnreadCount(): number {
  const queryClient = useQueryClient();
  useServerEvent('notification.created', () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
  });
  const isAuthenticated = useAuthStore((state) => state.status === 'authenticated');
  const { data } = useQuery({ ...notificationsQuery(), enabled: isAuthenticated });
  return data?.unreadCount ?? 0;
}
