import {
  AiKeyDtoSchema,
  type CreateAiKey,
  CreatedAiKeySchema,
  ProjectAiStateSchema,
  type UpdateAiKey,
} from '@repo/shared/app';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

/** AI-KEYS-PLAN AK7: the project's AI (`/projects/:id/ai`). Turning it on goes through the capabilities. */
const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/ai`;
const keyPath = (projectId: string, keyId: string) =>
  `${path(projectId)}/keys/${encodeURIComponent(keyId)}`;

export const aiKey = (projectId: string) => [...queryKeys.project(projectId), 'ai'] as const;

export function aiQuery(projectId: string) {
  return queryOptions({
    queryKey: aiKey(projectId),
    queryFn: ({ signal }) => apiRequest(path(projectId), { schema: ProjectAiStateSchema, signal }),
  });
}

/** AK7.3: the one time a secret key is shown. */
export function createAiKey(projectId: string, input: CreateAiKey) {
  return apiRequest(`${path(projectId)}/keys`, {
    method: 'POST',
    body: input,
    schema: CreatedAiKeySchema,
  });
}

export function updateAiKey(projectId: string, keyId: string, patch: UpdateAiKey) {
  return apiRequest(keyPath(projectId, keyId), {
    method: 'PATCH',
    body: patch,
    schema: AiKeyDtoSchema,
  });
}

export function revokeAiKey(projectId: string, keyId: string) {
  return apiRequest(keyPath(projectId, keyId), { method: 'DELETE' });
}
