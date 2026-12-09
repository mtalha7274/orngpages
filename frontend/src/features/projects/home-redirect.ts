import type { Project } from '@repo/shared';
import type { QueryClient } from '@tanstack/react-query';
import { redirect } from 'react-router';
import { waitForAuthStatus } from '@/features/auth/auth-store';
import { projectsQuery } from './api';

/** Where opening a site leads: its new-site chat until the AI starts building, then the builder, with the chat beside Preview and the project settings. */
export function projectHomePath(project: Project): string {
  if (!project.intakeCompletedAt) {
    return `/projects/${project.id}/start`;
  }
  return `/projects/${project.id}`;
}

/** Where `/` sends a signed-in owner, based on their most recently updated project; with none, the projects page
 * (you, 2026-12-07; a new account's first steps start from sign-up instead). */
export function resolveHomePath(projects: readonly Project[]): string {
  const latest = projects.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  return latest ? projectHomePath(latest) : '/projects';
}

export function homeLoader(queryClient: QueryClient) {
  return async () => redirect(resolveHomePath(await queryClient.ensureQueryData(projectsQuery())));
}

/** `/` is the landing page for signed-out visitors; signed-in owners go straight to their site. */
export function landingLoader(queryClient: QueryClient) {
  const toHome = homeLoader(queryClient);
  return async () => ((await waitForAuthStatus()) === 'authenticated' ? toHome() : null);
}

/** OPEN-SOURCE-PLAN OS1.3.7: `/` without a landing page (self-hosted): the owner's site, or the login. */
export function ownerHomeLoader(queryClient: QueryClient) {
  const toHome = homeLoader(queryClient);
  return async () =>
    (await waitForAuthStatus()) === 'authenticated' ? toHome() : redirect('/login');
}
