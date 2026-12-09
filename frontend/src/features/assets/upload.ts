import {
  type Asset,
  AssetListSchema,
  AssetSchema,
  MAX_LOGO_BYTES,
  MAX_UPLOAD_BYTES,
  UPLOAD_MIME_TYPES,
  UploadUrlResponseSchema,
} from '@repo/shared/assets';
import { ApiError } from '@/lib/api/errors';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiRequest, refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';

export type UploadKind = 'LOGO' | 'UPLOAD';

/** Returns a friendly problem with the file, or null when it can be uploaded. */
export function validateImageFile(file: File, kind: UploadKind): string | null {
  if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'Please choose a PNG, JPG or WebP image.';
  }
  const limit = kind === 'LOGO' ? MAX_LOGO_BYTES : MAX_UPLOAD_BYTES;
  return file.size > limit
    ? `That image is too large. The limit is ${limit / 1024 / 1024} MB.`
    : null;
}

/** One try at sending the image's bytes to our API (`PUT …/assets/:assetId/file`), with upload progress. */
function putOnce(
  url: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    // XHR rather than fetch: fetch has no upload progress events.
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.withCredentials = true;
    request.setRequestHeader('Content-Type', file.type);
    const accessToken = useAuthStore.getState().accessToken;
    if (accessToken) request.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        onProgress?.(event.loaded / event.total);
      }
    });
    request.addEventListener('load', () => resolve(request.status));
    request.addEventListener('error', () =>
      reject(
        new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: "We couldn't reach the server. Check your connection and try again.",
        }),
      ),
    );
    request.send(file);
  });
}

/**
 * The image's bytes go to our API, which stores them (you, 2026-12-07: R2 refuses the browser form uploads used
 * before, so every upload failed in production). An expired sign-in is renewed once, as `apiRequest` does.
 */
async function sendFile(
  projectId: string,
  assetId: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  const url = new URL(
    `${env.VITE_API_BASE_URL}/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/file`,
    window.location.origin,
  ).toString();
  let status = await putOnce(url, file, onProgress);
  if (status === 401 && (await refreshAccessToken())) {
    status = await putOnce(url, file, onProgress);
  }
  if (status === 413) {
    throw new ApiError({
      status,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'That image is too large. Try a smaller one.',
    });
  }
  if (status < 200 || status >= 300) {
    throw new ApiError({
      status,
      code: 'UPLOAD_FAILED',
      message: "We couldn't upload that image. Please try again.",
    });
  }
  onProgress?.(1);
}

/** An upload (B6.1): start it (the new image's id), send the file to our API, then confirm. */
export async function uploadImage(
  projectId: string,
  file: File,
  kind: UploadKind,
  onProgress?: (fraction: number) => void,
): Promise<Asset> {
  const base = `/projects/${encodeURIComponent(projectId)}/assets`;
  const started = await apiRequest(`${base}/upload-url`, {
    method: 'POST',
    body: { kind, mimeType: file.type, sizeBytes: file.size },
    schema: UploadUrlResponseSchema,
  });
  await sendFile(projectId, started.assetId, file, onProgress);
  return apiRequest(base, {
    method: 'POST',
    body: { assetId: started.assetId },
    schema: AssetSchema,
    alwaysValidate: true,
  });
}

export async function listAssets(projectId: string, signal?: AbortSignal): Promise<Asset[]> {
  const { items } = await apiRequest(`/projects/${encodeURIComponent(projectId)}/assets`, {
    schema: AssetListSchema,
    signal,
  });
  return items;
}
