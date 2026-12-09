import type { Project } from '@repo/shared';
import type { QueryClient } from '@tanstack/react-query';
import { data, type LoaderFunctionArgs } from 'react-router';
import { isApiError } from '@/lib/api/errors';
import { projectQuery } from './api';

/** Loader for project routes. A project that isn't the owner's (403) or doesn't exist (404) shows the 404 page. */
export function requireProjectOwner(queryClient: QueryClient) {
  return async ({ params }: LoaderFunctionArgs): Promise<Project> => {
    const { projectId } = params;
    if (!projectId) {
      throw data(null, { status: 404 });
    }
    try {
      return await queryClient.ensureQueryData(projectQuery(projectId));
    } catch (error) {
      if (isApiError(error) && (error.status === 403 || error.status === 404)) {
        throw data(null, { status: 404 });
      }
      throw error;
    }
  };
}
