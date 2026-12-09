import type {
  AddRedirectRequest,
  SearchSettings,
  SeoReviewResponse,
  UpdateSearchSettingsRequest,
  UpdateSeoPageRequest,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

/** ANALYTICS-SEO-PLAN AS4.3: the SEO & AI search page. */
const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

export const seoKeys = {
  review: (projectId: string) => ['projects', projectId, 'seo'] as const,
};

export function seoReviewQuery(projectId: string) {
  return queryOptions({
    queryKey: seoKeys.review(projectId),
    queryFn: ({ signal }) => apiRequest<SeoReviewResponse>(`${base(projectId)}/seo`, { signal }),
    staleTime: 30_000,
  });
}

export function updateSeoPage(projectId: string, body: UpdateSeoPageRequest) {
  return apiRequest(`${base(projectId)}/seo/pages`, { method: 'PATCH', body });
}

export function updateSearchSettings(projectId: string, body: UpdateSearchSettingsRequest) {
  return apiRequest<SearchSettings>(`${base(projectId)}/search-settings`, { method: 'PUT', body });
}

export function addRedirect(projectId: string, body: AddRedirectRequest) {
  return apiRequest(`${base(projectId)}/seo/redirects`, { method: 'POST', body });
}

export function removeRedirect(projectId: string, fromPath: string) {
  return apiRequest(`${base(projectId)}/seo/redirects?from=${encodeURIComponent(fromPath)}`, {
    method: 'DELETE',
  });
}
