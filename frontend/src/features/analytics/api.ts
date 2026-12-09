import type { AnalyticsQuery, AnalyticsResponse } from '@repo/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

/** ANALYTICS-SEO-PLAN AS3.2: the Analytics page's numbers and the live count. */
const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/analytics`;

export const analyticsKeys = {
  all: (projectId: string) => ['projects', projectId, 'analytics'] as const,
};

export function analyticsQuery(projectId: string, query: AnalyticsQuery) {
  return queryOptions({
    queryKey: [...analyticsKeys.all(projectId), query.range, query.group],
    queryFn: ({ signal }) =>
      apiRequest<AnalyticsResponse>(
        `${base(projectId)}?range=${query.range}&group=${query.group}`,
        { signal },
      ),
    placeholderData: keepPreviousData,
    // The counters reach the database once a minute.
    staleTime: 60_000,
  });
}

export function liveVisitorsQuery(projectId: string, enabled: boolean) {
  return queryOptions({
    queryKey: [...analyticsKeys.all(projectId), 'live'],
    queryFn: ({ signal }) => apiRequest<{ now: number }>(`${base(projectId)}/live`, { signal }),
    enabled,
    refetchInterval: 30_000,
  });
}
