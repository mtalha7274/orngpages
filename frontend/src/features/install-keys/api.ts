import {
  type InstallKeysResponse,
  InstallKeysResponseSchema,
  type InstallServiceId,
  InstallKeyTestResultSchema,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

/** OPEN-SOURCE-PLAN OS2.2.2: the Keys page (a single-owner install only). */
export const installKeysQuery = () =>
  queryOptions({
    queryKey: ['install-keys'] as const,
    queryFn: () => apiRequest('/install/keys', { schema: InstallKeysResponseSchema }),
  });

export function saveInstallKey(name: string, value: string): Promise<InstallKeysResponse> {
  return apiRequest(`/install/keys/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { value },
    schema: InstallKeysResponseSchema,
  });
}

export function removeInstallKey(name: string): Promise<InstallKeysResponse> {
  return apiRequest(`/install/keys/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    schema: InstallKeysResponseSchema,
  });
}

export function testInstallService(service: InstallServiceId) {
  return apiRequest(`/install/keys/test/${service}`, {
    method: 'POST',
    schema: InstallKeyTestResultSchema,
    timeoutMs: 20_000,
  });
}
