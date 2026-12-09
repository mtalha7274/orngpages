import type { DataExportListDto } from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiRequest, refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';

/** CODE-EXPORT-PLAN CE6.1: the Settings anchor the Code view's Download dialog links to. */
export const DATA_EXPORT_ANCHOR = 'data';

/** What the project has to download. */
export const dataExportKey = (projectId: string) => ['projects', projectId, 'data-export'] as const;

export const dataExportQuery = (projectId: string) =>
  queryOptions({
    queryKey: dataExportKey(projectId),
    queryFn: ({ signal }) =>
      apiRequest<DataExportListDto>(`/projects/${encodeURIComponent(projectId)}/data-export`, {
        signal,
      }),
    staleTime: 30_000,
  });

/** One file (authenticated, so fetched and saved rather than a plain link). */
export async function downloadDataFile(path: string, filename: string): Promise<void> {
  const url = new URL(`${env.VITE_API_BASE_URL}${path}`, window.location.origin);
  const send = () =>
    fetch(url, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` },
    });
  let response = await send();
  if (response.status === 401 && (await refreshAccessToken())) {
    response = await send();
  }
  if (!response.ok) {
    throw new Error("The download didn't start. Please try again.");
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
