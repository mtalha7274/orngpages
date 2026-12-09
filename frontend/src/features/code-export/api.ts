import type { CodeExportInfoDto, CodeExportLinkDto } from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

/** CODE-EXPORT-PLAN CE3: what the download holds, and its one-time link. */
const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/code/export`;

/** The first ask for a version builds the zip (photos included), so it can take a while. */
const BUILD_TIMEOUT_MS = 120_000;

export const codeExportKey = (projectId: string) =>
  ['projects', projectId, 'code', 'export'] as const;

export const codeExportQuery = (projectId: string) =>
  queryOptions({
    queryKey: codeExportKey(projectId),
    queryFn: ({ signal }) =>
      apiRequest<CodeExportInfoDto>(base(projectId), { signal, timeoutMs: BUILD_TIMEOUT_MS }),
    staleTime: 30_000,
    retry: false,
  });

export function requestDownloadLink(projectId: string): Promise<CodeExportLinkDto> {
  return apiRequest<CodeExportLinkDto>(`${base(projectId)}/link`, {
    method: 'POST',
    timeoutMs: BUILD_TIMEOUT_MS,
  });
}
