import { type DomainState, DomainStateSchema, DomainEmailCheckSchema } from '@repo/shared/domains';
import { queryOptions } from '@tanstack/react-query';
import { isApiError } from '@/lib/api/errors';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

export async function getDomain(
  projectId: string,
  signal?: AbortSignal,
): Promise<DomainState | null> {
  try {
    return await apiRequest(`${base(projectId)}/domain`, {
      schema: DomainStateSchema,
      alwaysValidate: true,
      signal,
    });
  } catch (error) {
    if (isApiError(error) && error.status === 404) {
      return null;
    }
    throw error;
  }
}

export function domainQuery(projectId: string) {
  return queryOptions({
    queryKey: queryKeys.domain(projectId),
    queryFn: ({ signal }) => getDomain(projectId, signal),
  });
}

export function connectDomain(projectId: string, domain: string): Promise<DomainState> {
  return apiRequest(`${base(projectId)}/domain`, {
    method: 'PUT',
    body: { domain },
    schema: DomainStateSchema,
    alwaysValidate: true,
  });
}

export function checkDomainNow(projectId: string): Promise<DomainState> {
  return apiRequest(`${base(projectId)}/domain/check`, {
    method: 'POST',
    schema: DomainStateSchema,
    alwaysValidate: true,
  });
}

export function removeDomain(projectId: string): Promise<void> {
  return apiRequest(`${base(projectId)}/domain`, { method: 'DELETE' });
}

/** EXPERIENCE-PLAN U8.1: the email already on a domain (it keeps working when the site connects). */
export function domainEmailCheck(projectId: string, domain: string, signal?: AbortSignal) {
  return apiRequest(
    `/projects/${encodeURIComponent(projectId)}/domain/email-check?domain=${encodeURIComponent(domain)}`,
    { schema: DomainEmailCheckSchema, signal },
  );
}
