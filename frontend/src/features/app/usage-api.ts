import type { AppUsage } from '@repo/shared/app';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import type { DataEnv } from './api';

/** Under `appKeys.all`, so every save that refreshes the project's data refreshes the meters too. */
export const usageKey = (projectId: string, env: DataEnv) =>
  ['projects', projectId, 'app', 'usage', env] as const;

/** OFFER-PLAN OF4: how much of its allowance one data env holds (records, accounts, file storage). */
export function appUsageQuery(projectId: string, env: DataEnv) {
  return queryOptions({
    queryKey: usageKey(projectId, env),
    queryFn: ({ signal }) =>
      apiRequest<AppUsage>(
        `/projects/${encodeURIComponent(projectId)}/app/usage?env=${encodeURIComponent(env)}`,
        { signal },
      ),
    staleTime: 5_000,
  });
}
