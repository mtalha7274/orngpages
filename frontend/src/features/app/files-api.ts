import type { AppFile } from '@repo/shared/app';
import { queryOptions } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiRequest, refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';
import type { DataEnv } from './api';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/app/files`;

export const filesKey = (projectId: string, dataEnv: DataEnv) =>
  ['projects', projectId, 'app', 'files', dataEnv] as const;

/** CAPABILITIES-PLAN CB10: the uploads visitors made on the app, newest first. */
export function filesQuery(projectId: string, dataEnv: DataEnv) {
  return queryOptions({
    queryKey: filesKey(projectId, dataEnv),
    queryFn: ({ signal }) => apiRequest<AppFile[]>(`${base(projectId)}?env=${dataEnv}`, { signal }),
  });
}

export function deleteFile(projectId: string, dataEnv: DataEnv, fileId: string): Promise<void> {
  return apiRequest(`${base(projectId)}/${encodeURIComponent(fileId)}?env=${dataEnv}`, {
    method: 'DELETE',
  });
}

/** The file itself, with the owner's token (an <img> can't send it). */
export async function fetchFile(
  projectId: string,
  dataEnv: DataEnv,
  fileId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const url = new URL(
    `${env.VITE_API_BASE_URL}${base(projectId)}/${encodeURIComponent(fileId)}?env=${dataEnv}`,
    window.location.origin,
  );
  const send = () =>
    fetch(url, {
      credentials: 'include',
      signal,
      headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` },
    });
  let response = await send();
  if (response.status === 401 && (await refreshAccessToken())) {
    response = await send();
  }
  if (!response.ok) {
    throw new Error("The file didn't load. Try again.");
  }
  return response.blob();
}

/** A data: URL, which the dashboard's image policy allows (blob: isn't). */
export function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Unreadable file')),
    );
    reader.addEventListener('error', () => reject(reader.error ?? new Error('Unreadable file')));
    reader.readAsDataURL(blob);
  });
}

/** An image's preview, cached for the session: uploads never change. */
export function filePreviewQuery(projectId: string, dataEnv: DataEnv, file: AppFile) {
  return queryOptions({
    queryKey: [...filesKey(projectId, dataEnv), file.id, 'preview'] as const,
    queryFn: async ({ signal }) => asDataUrl(await fetchFile(projectId, dataEnv, file.id, signal)),
    enabled: file.type.startsWith('image/'),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
}

export async function downloadFile(projectId: string, dataEnv: DataEnv, file: AppFile) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await fetchFile(projectId, dataEnv, file.id));
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

export function formatBytes(size: number | null): string | null {
  if (size === null) return null;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  if (size < 1024 * 1024 * 1024) return `${Number((size / (1024 * 1024)).toFixed(1))} MB`;
  return `${Number((size / (1024 * 1024 * 1024)).toFixed(1))} GB`;
}
