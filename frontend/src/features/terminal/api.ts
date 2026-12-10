import {
  type TerminalOpenResponse,
  TerminalOpenResponseSchema,
  TerminalStatusResponseSchema,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

/** OPEN-SOURCE-PLAN OS5: starts (or reuses) the project's terminal and gets its iframe's one-time link. */
export function openTerminal(projectId: string): Promise<TerminalOpenResponse> {
  return apiRequest(`/projects/${projectId}/terminal`, {
    method: 'POST',
    schema: TerminalOpenResponseSchema,
    // Writing the folder out and starting ttyd can take a few seconds on a big project.
    timeoutMs: 30_000,
  });
}

/** Stops the terminal (the shell and what runs in it); the folder stays. */
export function stopTerminal(projectId: string): Promise<void> {
  return apiRequest(`/projects/${projectId}/terminal`, { method: 'DELETE' });
}

/** Whether it runs, and the folder's last save (polled while the panel is open). */
export const terminalStatusQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.terminal(projectId),
    queryFn: () =>
      apiRequest(`/projects/${projectId}/terminal`, { schema: TerminalStatusResponseSchema }),
    refetchInterval: 3000,
  });
