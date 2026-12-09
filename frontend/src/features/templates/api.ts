import {
  type Project,
  ProjectSchema,
  type SiteTemplateList,
  SiteTemplateListSchema,
  type SiteTemplatePreview,
  SiteTemplatePreviewSchema,
  type UseTemplateRequest,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiRequest } from '@/lib/api/http';

/**
 * MCP-FIRST-PLAN MF2.2: the gallery is public, but while the AI chat is off it's only there for accounts that keep the
 * chat, so a signed-in owner's token goes with it. Never a refresh: a visitor's call stays a visitor's.
 */
function viewerHeaders(): Record<string, string> | undefined {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

/** docs/TEMPLATES-PLAN.md: the template gallery, previews and starting a site from one. */

export function templatesQuery() {
  return queryOptions({
    queryKey: ['templates'] as const,
    queryFn: ({ signal }): Promise<SiteTemplateList> =>
      apiRequest('/templates', {
        schema: SiteTemplateListSchema,
        signal,
        authenticated: false,
        headers: viewerHeaders(),
      }),
    staleTime: 5 * 60_000,
  });
}

export function templatePreviewQuery(slug: string) {
  return queryOptions({
    queryKey: ['templates', slug, 'preview'] as const,
    queryFn: ({ signal }): Promise<SiteTemplatePreview> =>
      apiRequest(`/templates/${encodeURIComponent(slug)}/preview`, {
        schema: SiteTemplatePreviewSchema,
        signal,
        authenticated: false,
        headers: viewerHeaders(),
      }),
    staleTime: 5 * 60_000,
  });
}

export function applyTemplate(projectId: string, request: UseTemplateRequest): Promise<Project> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/template`, {
    method: 'POST',
    body: request,
    schema: ProjectSchema,
    // Builds and saves the whole site in one request.
    timeoutMs: 60_000,
  });
}
