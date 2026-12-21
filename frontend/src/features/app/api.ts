import type {
  AppChangeSet,
  AppOverview,
  CreateRecordsRequest,
  ProjectSecret,
  SaveSecretRequest,
  SaveSecretResult,
  RecordsPage,
  UpdateRecordsRequest,
  WriteRecordsResponse,
} from '@repo/shared/app';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

/** DYNAMIC-SITES-PLAN DY2.5: the owner's records (Products). */
const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/app`;

export const appKeys = {
  all: (projectId: string) => ['projects', projectId, 'app'] as const,
  overview: (projectId: string) => ['projects', projectId, 'app', 'overview'] as const,
  records: (projectId: string, collection: string, search: string) =>
    ['projects', projectId, 'app', 'records', collection, search] as const,
};

/** CAPABILITIES-PLAN CB6: `live` is what the published project stores; `preview` is what people made while trying the
 * preview (the owner included), kept apart and never published. */
export type DataEnv = 'live' | 'preview';

export function appOverviewQuery(projectId: string, enabled = true, env: DataEnv = 'live') {
  return queryOptions({
    queryKey: env === 'live' ? appKeys.overview(projectId) : [...appKeys.overview(projectId), env],
    queryFn: ({ signal }) =>
      apiRequest<AppOverview>(env === 'live' ? base(projectId) : `${base(projectId)}?env=${env}`, {
        signal,
      }),
    enabled,
    staleTime: 30_000,
  });
}

/** Cloud → Secrets: names and hints only, never values. */
export function secretsQuery(projectId: string) {
  return queryOptions({
    queryKey: secretsKey(projectId),
    queryFn: ({ signal }) => apiRequest<ProjectSecret[]>(`${base(projectId)}/secrets`, { signal }),
  });
}

export const secretsKey = (projectId: string) => [...appKeys.all(projectId), 'secrets'] as const;

/** APP-INTENT-PLAN AD16: add a secret, or change its value, group or note. The value is never sent back. */
export function saveSecret(projectId: string, name: string, body: SaveSecretRequest) {
  return apiRequest<SaveSecretResult>(`${base(projectId)}/secrets/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
  });
}

export function deleteSecret(projectId: string, name: string) {
  return apiRequest(`${base(projectId)}/secrets/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
}

export interface RecordPageOptions {
  limit: number;
  offset: number;
  filter?: 'hidden' | 'out';
  env?: DataEnv;
}

export function recordsQuery(
  projectId: string,
  collection: string,
  search = '',
  page?: RecordPageOptions,
) {
  const params = new URLSearchParams({ limit: String(page?.limit ?? 200) });
  if (page) {
    params.set('offset', String(page.offset));
    if (page.filter) params.set('filter', page.filter);
    if (page.env === 'preview') params.set('env', 'preview');
  }
  if (search) {
    params.set('search', search);
  }
  return queryOptions({
    queryKey: page
      ? [...appKeys.records(projectId, collection, search), page]
      : appKeys.records(projectId, collection, search),
    placeholderData: page ? keepPreviousData : undefined,
    queryFn: ({ signal }) =>
      apiRequest<RecordsPage>(
        `${base(projectId)}/records/${encodeURIComponent(collection)}?${params}`,
        {
          signal,
        },
      ),
  });
}

/** `?env=preview` for the preview's test data; live has no parameter. */
const envQuery = (env: DataEnv = 'live') => (env === 'preview' ? '?env=preview' : '');

export function createRecords(
  projectId: string,
  collection: string,
  body: CreateRecordsRequest,
  env?: DataEnv,
) {
  return apiRequest<WriteRecordsResponse>(
    `${base(projectId)}/records/${encodeURIComponent(collection)}${envQuery(env)}`,
    { method: 'POST', body },
  );
}

export function updateRecords(
  projectId: string,
  collection: string,
  body: UpdateRecordsRequest,
  env?: DataEnv,
) {
  return apiRequest<WriteRecordsResponse>(
    `${base(projectId)}/records/${encodeURIComponent(collection)}${envQuery(env)}`,
    { method: 'PATCH', body },
  );
}

export function deleteRecords(projectId: string, collection: string, ids: string[], env?: DataEnv) {
  return apiRequest<WriteRecordsResponse>(
    `${base(projectId)}/records/${encodeURIComponent(collection)}/delete${envQuery(env)}`,
    { method: 'POST', body: { ids } },
  );
}

/** BUILD-DEPTH-PLAN BD2.3: removes a table's sample rows (one Undo). */
export function removeSamples(projectId: string, collection: string) {
  return apiRequest<WriteRecordsResponse>(
    `${base(projectId)}/records/${encodeURIComponent(collection)}/remove-samples`,
    { method: 'POST' },
  );
}

export function revertChange(projectId: string, changeSetId: string) {
  return apiRequest<WriteRecordsResponse>(
    `${base(projectId)}/changes/${encodeURIComponent(changeSetId)}/revert`,
    { method: 'POST' },
  );
}

export function changesQuery(projectId: string) {
  return queryOptions({
    queryKey: [...appKeys.all(projectId), 'changes'] as const,
    queryFn: ({ signal }) => apiRequest<AppChangeSet[]>(`${base(projectId)}/changes`, { signal }),
  });
}
