import type { DataHomeDto, DataLinkResult } from '@repo/shared/app';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { appKeys } from '@/features/app/api';
import { capabilitiesKey } from '@/features/capabilities/api';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/data-home`;

/** SHARED-DATA-PLAN SD6: where this project's data lives, what uses it, and what it could use instead. */
export const dataHomeQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.dataHome(projectId),
    queryFn: ({ signal }) => apiRequest<DataHomeDto>(base(projectId), { signal }),
    staleTime: 30_000,
  });

/** Everything a link starting or ending changes, for this project and the other one. */
function useRefreshAfterLink(projectId: string) {
  const queryClient = useQueryClient();
  return async (otherId: string | null) => {
    for (const id of [projectId, ...(otherId ? [otherId] : [])]) {
      // eslint-disable-next-line no-await-in-loop -- two projects at most
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.dataHome(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.project(id), exact: true }),
        queryClient.invalidateQueries({ queryKey: appKeys.all(id) }),
        queryClient.invalidateQueries({ queryKey: capabilitiesKey(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.code(id) }),
      ]);
    }
  };
}

/** Makes this project use `homeId`'s data. */
export function useLinkDataHome(projectId: string) {
  const refresh = useRefreshAfterLink(projectId);
  return useMutation({
    meta: { suppressErrorToast: true },
    mutationFn: (homeId: string) =>
      apiRequest<DataLinkResult>(base(projectId), { method: 'PUT', body: { homeId } }),
    onSuccess: async (_result, homeId) => refresh(homeId),
  });
}

/** This project goes back to its own data. */
export function useUnlinkDataHome(projectId: string) {
  const refresh = useRefreshAfterLink(projectId);
  return useMutation({
    meta: { suppressErrorToast: true },
    mutationFn: (_homeId: string | null) =>
      apiRequest<DataHomeDto>(base(projectId), { method: 'DELETE' }),
    onSuccess: async (_result, homeId) => refresh(homeId),
  });
}
