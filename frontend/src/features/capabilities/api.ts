import { reloadPreview } from '@/features/preview/reload-preview';
import type { CapabilityId } from '@repo/shared/app';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appKeys } from '@/features/app/api';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

/** CAPABILITIES-PLAN CB4: what the project has on and what the account may turn on. */
export const capabilitiesKey = (projectId: string) =>
  ['projects', projectId, 'capabilities'] as const;

export function capabilitiesQuery(projectId: string) {
  return queryOptions({
    queryKey: capabilitiesKey(projectId),
    queryFn: ({ signal }) =>
      apiRequest<{ enabled: CapabilityId[]; available: CapabilityId[] }>(
        `/projects/${encodeURIComponent(projectId)}/capabilities`,
        { signal },
      ),
    staleTime: 60_000,
  });
}

/**
 * EXTERNAL-BACKEND-PLAN EB8: false when this project can't use our own database, sign-in and files (they're switched
 * off and it never used them), so its data goes to the owner's Supabase. Undefined until we know.
 */
export function useBuiltInBackend(projectId: string): boolean | undefined {
  return useQuery(capabilitiesQuery(projectId)).data?.available.includes('database');
}

/** Turns one on (with what it needs), then refreshes the project so the panel lists it. */
export function useEnableCapability(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (capability: CapabilityId) =>
      apiRequest<{ enabled: CapabilityId[]; added: CapabilityId[] }>(
        `/projects/${encodeURIComponent(projectId)}/capabilities`,
        { method: 'POST', body: { capability } },
      ),
    onSuccess: () => refreshCapabilities(queryClient, projectId),
  });
}

export function refreshCapabilities(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId), exact: true });
  void queryClient.invalidateQueries({ queryKey: capabilitiesKey(projectId) });
  void queryClient.invalidateQueries({ queryKey: appKeys.all(projectId) });
  // What a capability adds to the page (the Chatbot's popup) arrives with a full load.
  reloadPreview();
}
