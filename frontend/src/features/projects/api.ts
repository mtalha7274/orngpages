import { type Project, type ProjectList, ProjectListSchema, ProjectSchema } from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

export function getProjectList(signal?: AbortSignal): Promise<ProjectList> {
  return apiRequest('/projects', { schema: ProjectListSchema, signal });
}

export async function listProjects(signal?: AbortSignal): Promise<Project[]> {
  return (await getProjectList(signal)).items;
}

export function getProject(projectId: string, signal?: AbortSignal): Promise<Project> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}`, {
    schema: ProjectSchema,
    signal,
  });
}

/** The owner's live sites (not deleted ones). */
export function projectsQuery() {
  return queryOptions({
    queryKey: queryKeys.projects(),
    queryFn: ({ signal }) => listProjects(signal),
  });
}

/** MULTI-PROJECT M2: the "Your sites" page: sites, recently deleted ones and the account's limit. */
export function projectOverviewQuery() {
  return queryOptions({
    queryKey: queryKeys.projectOverview(),
    queryFn: ({ signal }) => getProjectList(signal),
  });
}

export function projectQuery(projectId: string) {
  return queryOptions({
    queryKey: queryKeys.project(projectId),
    queryFn: ({ signal }) => getProject(projectId, signal),
  });
}

export function renameProject(projectId: string, name: string): Promise<Project> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    body: { name },
    schema: ProjectSchema,
  });
}

/** MCP-FIRST-PLAN MF1.5: with the AI chat off, a project still waiting for its first message opens in the builder. */
export function completeIntake(projectId: string): Promise<{ ok: true }> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/intake/complete`, {
    method: 'POST',
  });
}

/** M1.1: offline at once, restorable for a week. */
export function deleteProject(projectId: string): Promise<void> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
}

export function restoreProject(projectId: string): Promise<Project> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/restore`, {
    method: 'POST',
    schema: ProjectSchema,
  });
}

export const PROJECT_LIMIT_REACHED = 'PROJECT_LIMIT_REACHED';
