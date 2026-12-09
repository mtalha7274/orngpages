import { type Project, ProjectSchema } from '@repo/shared';
import {
  type Deployment,
  DeploymentSchema,
  type PublishReadiness,
  PublishReadinessSchema,
  type SlugAvailability,
  SlugAvailabilitySchema,
} from '@repo/shared/publish';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

export function getPublishReadiness(
  projectId: string,
  signal?: AbortSignal,
): Promise<PublishReadiness> {
  return apiRequest(`${base(projectId)}/publish-readiness`, {
    schema: PublishReadinessSchema,
    alwaysValidate: true,
    signal,
  });
}

export function publishReadinessQuery(projectId: string) {
  return queryOptions({
    queryKey: [...queryKeys.project(projectId), 'publish-readiness'],
    queryFn: ({ signal }) => getPublishReadiness(projectId, signal),
  });
}

export function checkSlugAvailability(projectId: string, slug: string): Promise<SlugAvailability> {
  return apiRequest(`${base(projectId)}/slug-availability?slug=${encodeURIComponent(slug)}`, {
    schema: SlugAvailabilitySchema,
    alwaysValidate: true,
  });
}

export function updateSlug(projectId: string, slug: string): Promise<Project> {
  return apiRequest(`${base(projectId)}/slug`, {
    method: 'PATCH',
    body: { slug },
    schema: ProjectSchema,
    alwaysValidate: true,
  });
}

export function createDeployment(projectId: string): Promise<Deployment> {
  return apiRequest(`${base(projectId)}/deployments`, {
    method: 'POST',
    schema: DeploymentSchema,
    alwaysValidate: true,
  });
}

export function getDeployment(deploymentId: string, signal?: AbortSignal): Promise<Deployment> {
  return apiRequest(`/deployments/${encodeURIComponent(deploymentId)}`, {
    schema: DeploymentSchema,
    alwaysValidate: true,
    signal,
  });
}

export function unpublishProject(projectId: string): Promise<Project> {
  return apiRequest(`${base(projectId)}/unpublish`, {
    method: 'POST',
    schema: ProjectSchema,
    alwaysValidate: true,
  });
}
