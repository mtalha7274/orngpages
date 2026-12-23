import type { QueryClient } from '@tanstack/react-query';
import { type LoaderFunctionArgs, redirect } from 'react-router';
import type { CreateProjectRequest, Project } from '@repo/shared';
import {
  PROJECT_LIMIT_REACHED,
  projectOverviewQuery,
  projectQuery,
  projectsQuery,
} from '@/features/projects/api';
import { useAuthStore } from '@/features/auth/auth-store';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { createProject } from './api';

/**
 * `/onboarding`: continue the newest site still being described, or start a new one. An account without projects
 * that can connect its own AI gets the setup steps, however often it's opened: signing in sends every open tab here, and
 * a second tab once went past them and made an empty project (2026-12-23).
 */
export function startOnboardingLoader(queryClient: QueryClient) {
  return async () => {
    const projects = await queryClient.ensureQueryData(projectsQuery());
    const user = useAuthStore.getState().user;
    if (projects.length === 0 && user?.features.includes('mcp')) {
      return redirect('/onboarding/connect');
    }
    const unfinished = projects
      .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .find((project) => !project.intakeCompletedAt);
    return redirect(unfinished ? `/projects/${unfinished.id}/start` : '/onboarding/new');
  };
}

/**
 * MULTI-PROJECT M3.1 / PLAN-MODE-PLAN PM6: `/onboarding/new` (and an edition's start pages under `/onboarding`) start
 * a new project without creating one: it's created when the first message is sent (or the start page's choice is
 * made), so opening the page and leaving leaves nothing behind. At the limit, "Your projects" explains it straight
 * away.
 */
export function newProjectLoader(queryClient: QueryClient) {
  return () => atLimit(queryClient);
}

async function atLimit(queryClient: QueryClient) {
  const overview = await queryClient.fetchQuery(projectOverviewQuery());
  return overview.maxProjects !== undefined && overview.items.length >= overview.maxProjects
    ? redirect('/projects?limit=reached')
    : null;
}

/** PM6: the new project, made when its first message is sent or a start page's choice is made. */
export async function createNewProject(
  queryClient: QueryClient,
  input?: CreateProjectRequest,
): Promise<Project> {
  const project = await createProject(input);
  queryClient.setQueryData(queryKeys.project(project.id), project);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.projects() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.projectOverview() }),
  ]);
  return project;
}

/** M3.2: the new project wasn't made because the account is at its project limit. */
export function limitReached(error: unknown): boolean {
  return isApiError(error) && error.code === PROJECT_LIMIT_REACHED;
}

/** The builder is for sites the AI has started building; a site still being described goes back to its chat. */
export function requireIntakeDoneLoader(queryClient: QueryClient) {
  return async ({ params, request }: LoaderFunctionArgs) => {
    const projectId = params.projectId ?? '';
    const project = await queryClient.ensureQueryData(projectQuery(projectId));
    if (!project.intakeCompletedAt) {
      return redirect(`/projects/${projectId}/start${new URL(request.url).search}`);
    }
    return null;
  };
}
