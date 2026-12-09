import type {
  CodeFileContentDto,
  CodeLocksDto,
  CodePreviewDto,
  CodeTreeDto,
  CodeVersionDto,
  CodeVersionFilesDto,
  SaveCodeFilesRequest,
  SaveCodeFilesResponse,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { isApiError } from '@/lib/api/errors';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';
import { env } from '@/lib/env';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/code`;

/** CODE-SITE-PLAN C6: the compiled site for the sandboxed preview. Keeps the last good build while refetching. */
export const codePreviewQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.codePreview(projectId),
    queryFn: ({ signal }) =>
      apiRequest<CodePreviewDto>(`${base(projectId)}/preview`, { signal, timeoutMs: 60_000 }),
    // Keeps the last build on screen while refetching the same site, but never shows another site's (M3.5).
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === projectId ? previous : undefined,
    staleTime: 30_000,
  });

/**
 * CE1 / CE1.21: the download's files with sizes and hashes, no contents, plus the locks and the plan. A refetch sends
 * the last ETag back, so when nothing changed the server answers 304 and the cached tree stays.
 */
export const codeTreeQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.codeTree(projectId),
    queryFn: async ({ signal, client, queryKey }) => {
      const previous = client.getQueryData<CodeTreeDto>(queryKey);
      try {
        return await apiRequest<CodeTreeDto>(base(projectId), {
          signal,
          headers: previous?.etag ? { 'If-None-Match': previous.etag } : undefined,
        });
      } catch (error) {
        if (previous && isApiError(error) && error.status === 304) {
          return previous;
        }
        throw error;
      }
    },
  });

/**
 * CE1.21: one file's content, cached by its hash for good (the same hash is always the same content). Kept outside
 * the `code` key, so the invalidation after every AI change never refetches it.
 */
export const codeFileQuery = (projectId: string, path: string, hash: string) =>
  queryOptions({
    queryKey: ['code-file', projectId, path, hash] as const,
    queryFn: ({ signal }) =>
      apiRequest<CodeFileContentDto>(
        `${base(projectId)}/file?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(hash)}`,
        { signal, timeoutMs: 60_000 },
      ),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });

/** Newest first. */
export const codeVersionsQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.codeVersions(projectId),
    queryFn: ({ signal }) =>
      apiRequest<{ items: CodeVersionDto[] }>(`${base(projectId)}/versions`, { signal }),
  });

/** CE1.14: one file as it was at one version. A version never changes, so it's cached for good. */
export const codeVersionFileQuery = (projectId: string, versionId: string, path: string) =>
  queryOptions({
    queryKey: ['code-version-file', projectId, versionId, path] as const,
    queryFn: async ({ signal }) => {
      const result = await apiRequest<CodeVersionFilesDto>(
        `${base(projectId)}/versions/${encodeURIComponent(versionId)}/files?path=${encodeURIComponent(path)}`,
        { signal },
      );
      return { content: result.files[0]?.content ?? null };
    },
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });

export function saveCodeFiles(
  projectId: string,
  body: SaveCodeFilesRequest,
): Promise<SaveCodeFilesResponse> {
  return apiRequest(`${base(projectId)}/files`, { method: 'PUT', body, timeoutMs: 60_000 });
}

/** CE1.13: the whole list of locked paths (a folder ends with `/`). */
export function setCodeLocks(projectId: string, paths: string[]): Promise<CodeLocksDto> {
  return apiRequest(`${base(projectId)}/locks`, { method: 'PUT', body: { paths } });
}

export function restoreVersion(
  projectId: string,
  versionId: string,
): Promise<{ contentVersion: number }> {
  return apiRequest(`${base(projectId)}/versions/${encodeURIComponent(versionId)}/restore`, {
    method: 'POST',
  });
}

/** Absolute URL of the pinned site runtime (the sandboxed iframe has an opaque origin, so no relative URLs). */
export function vendorScriptUrl(path: string): string {
  return new URL(`${env.VITE_API_BASE_URL}${path}`, window.location.origin).toString();
}
