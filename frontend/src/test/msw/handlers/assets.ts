import {
  type Asset,
  ConfirmUploadRequestSchema,
  UploadUrlRequestSchema,
} from '@repo/shared/assets';
import { http, HttpResponse } from 'msw';
import { getMockDb, mockId, saveMockDb } from '../db';
import { notFound, validationError } from './responses';

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCodePoint(...bytes.subarray(offset, offset + 0x8000)));
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(chunks.join(''))}`;
}

/** Uploads (B6.1): start, send the bytes to the API, confirm, against an in-memory "bucket". */
export const assetHandlers = [
  http.get('*/api/v1/projects/:projectId/assets', ({ params }) =>
    HttpResponse.json({
      items: Object.values(getMockDb().assets).filter(
        (asset) => getMockDb().pendingUploads[asset.id]?.projectId === params.projectId,
      ),
      nextCursor: null,
    }),
  ),

  http.post('*/api/v1/projects/:projectId/assets/upload-url', async ({ params, request }) => {
    const parsed = UploadUrlRequestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return validationError(parsed.error, 'This file can’t be uploaded.');
    }
    const assetId = mockId('asset');
    getMockDb().pendingUploads[assetId] = { projectId: String(params.projectId), ...parsed.data };
    saveMockDb();
    return HttpResponse.json({ assetId });
  }),

  // The image's bytes, sent to the API, which stores them.
  http.put('*/api/v1/projects/:projectId/assets/:assetId/file', async ({ params, request }) => {
    const pending = getMockDb().pendingUploads[String(params.assetId)];
    if (!pending || pending.projectId !== params.projectId) return notFound();
    const file = await request.blob();
    if (file.size === 0) return new HttpResponse(null, { status: 400 });
    getMockDb().uploads[String(params.assetId)] = await blobToDataUrl(
      new Blob([file], { type: request.headers.get('content-type') ?? pending.mimeType }),
    );
    saveMockDb();
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('*/api/v1/projects/:projectId/assets', async ({ request }) => {
    const db = getMockDb();
    const parsed = ConfirmUploadRequestSchema.safeParse(await request.json());
    const assetId = parsed.data?.assetId ?? '';
    const pending = db.pendingUploads[assetId];
    const url = db.uploads[assetId];
    if (!pending || !url) {
      return notFound();
    }
    const asset: Asset = {
      id: assetId,
      kind: pending.kind,
      status: 'READY',
      url,
      mimeType: pending.mimeType,
      width: 512,
      height: 512,
      sizeBytes: pending.sizeBytes,
      alt: null,
      palette: [],
      createdAt: new Date().toISOString(),
    };
    db.assets[assetId] = asset;
    saveMockDb();
    return HttpResponse.json(asset, { status: 201 });
  }),
];
