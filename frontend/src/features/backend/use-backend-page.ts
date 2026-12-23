import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { backendChangesQuery, backendOverviewQuery, backendQuery } from './api';

/** EB6.1: the Supabase page: on a project that has its own Supabase, and for an owner who may connect one. */
export function useHasBackendPage(projectId: string): boolean {
  const { data } = useQuery(backendQuery(projectId));
  return Boolean(data && (data.backend || (data.available && data.canManage)));
}

/** EB6.14: Supabase takes a few seconds to say what's there, so it's asked as soon as the panel opens, not when the tab
 * does. */
export function useWarmBackend(projectId: string, seesCode: boolean): void {
  const queryClient = useQueryClient();
  const { data } = useQuery(backendQuery(projectId));
  const warm = seesCode && data?.backend?.status === 'ready';
  useEffect(() => {
    if (!warm) return;
    void queryClient.prefetchQuery(backendOverviewQuery(projectId));
    void queryClient.prefetchQuery(backendChangesQuery(projectId));
  }, [projectId, queryClient, warm]);
}
