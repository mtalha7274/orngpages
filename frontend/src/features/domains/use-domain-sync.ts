import { useQueryClient } from '@tanstack/react-query';
import { useServerEvent } from '@/lib/events/use-server-event';
import { queryKeys } from '@/lib/api/query-keys';

/** DOMAIN-CONNECT-PLAN N2.1: a domain status change refreshes the whole project (its domain, and the address Home
 * and the share links show), wherever the owner is in the app, plus the sites list. */
export function useDomainSync() {
  const queryClient = useQueryClient();
  useServerEvent('domain.updated', (event) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.project(event.projectId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects(), exact: true });
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectOverview() });
  });
}
