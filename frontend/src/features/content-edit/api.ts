import type { ContentEditRequest, ContentEditResponse } from '@repo/shared';
import type { Asset, ImportImageLinkResponse } from '@repo/shared/assets';
import { apiRequest } from '@/lib/api/http';
import { listAssets, uploadImage } from '@/features/assets/upload';

export function saveContentEdit(
  projectId: string,
  body: ContentEditRequest,
): Promise<ContentEditResponse> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/code/content-edit`, {
    method: 'POST',
    body,
    timeoutMs: 60_000,
  });
}

/** SITE-IMAGES-PLAN J4: a pasted image link. A Pexels link comes back as is; any other image is downloaded into
 * the media library first, so this can take a few seconds. */
export function importImageLink(
  projectId: string,
  url: string,
  alt: string,
): Promise<ImportImageLinkResponse> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/assets/image-link`, {
    method: 'POST',
    body: { url, ...(alt ? { alt } : {}) },
    timeoutMs: 45_000,
  });
}

const POLL_MS = 1_500;
const POLL_LIMIT = 20;

/** Uploads a photo and waits until it has a servable URL (large files are processed in the background). */
export async function uploadPhoto(projectId: string, file: File): Promise<Asset> {
  let asset = await uploadImage(projectId, file, 'UPLOAD');
  for (let attempt = 0; asset.status === 'PENDING' && attempt < POLL_LIMIT; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS)); // eslint-disable-line no-await-in-loop
    const assets = await listAssets(projectId); // eslint-disable-line no-await-in-loop
    asset = assets.find((entry) => entry.id === asset.id) ?? asset;
  }
  if (asset.status !== 'READY' || !asset.url) {
    throw new Error("That image couldn't be processed. Try a different one.");
  }
  return asset;
}
