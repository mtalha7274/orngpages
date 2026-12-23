import { useQuery } from '@tanstack/react-query';
import { backendQuery } from './api';

/** EB6.1: the Supabase tab: on a project that has its own Supabase, and for an owner who may connect one. */
export function useHasBackendPage(projectId: string): boolean {
  const { data } = useQuery(backendQuery(projectId));
  return Boolean(data && (data.backend || (data.available && data.canManage)));
}
