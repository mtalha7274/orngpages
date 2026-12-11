import { TEAM_PAUSED_ERROR, type Project } from '@repo/shared';
import type { QueryClient } from '@tanstack/react-query';
import { data, type LoaderFunctionArgs } from 'react-router';
import { isApiError } from '@/lib/api/errors';
import { projectQuery } from './api';

/** Loader for project routes. A project that isn't the owner's (403) or doesn't exist (404) shows the 404 page; one
 * whose team is paused says so (TEAMS-PLAN TM8.4). */
export function requireProjectOwner(queryClient: QueryClient) {
  return async ({ params }: LoaderFunctionArgs): Promise<Project> => {
    const { projectId } = params;
    if (!projectId) {
      throw data(null, { status: 404 });
    }
    try {
      return await queryClient.ensureQueryData(projectQuery(projectId));
    } catch (error) {
      if (isApiError(error) && error.code === TEAM_PAUSED_ERROR) {
        const ownerName = (error.details as { ownerName?: string | null } | undefined)?.ownerName;
        throw data(
          { ownerName: ownerName ?? null },
          { status: 403, statusText: TEAM_PAUSED_ERROR },
        );
      }
      if (isApiError(error) && (error.status === 403 || error.status === 404)) {
        throw data(null, { status: 404 });
      }
      throw error;
    }
  };
}
