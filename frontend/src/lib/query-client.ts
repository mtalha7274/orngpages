import { MutationCache, type Query, QueryClient } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { isApiError } from './api/errors';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Set when the mutation shows its own error UI instead of the global toast. */
      suppressErrorToast?: boolean;
    };
  }
}

export const MAX_QUERY_RETRIES = 2;

export function shouldRetryRequest(failureCount: number, error: unknown): boolean {
  return failureCount < MAX_QUERY_RETRIES && isApiError(error) && error.isRetryable;
}

/** The live preview and notifications refresh when the owner comes back to the tab. */
export function shouldRefetchOnFocus(query: Query): boolean {
  const [scope, , resource] = query.queryKey;
  return scope === 'notifications' || (scope === 'projects' && resource === 'code');
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => {
        if (mutation.meta?.suppressErrorToast) {
          return;
        }
        toast.error(isApiError(error) ? error.message : 'Something went wrong. Please try again.');
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetryRequest,
        refetchOnWindowFocus: shouldRefetchOnFocus,
      },
      mutations: { retry: false },
    },
  });
}
