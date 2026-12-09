import { z } from 'zod';

/** `image/heic` is accepted on upload but always converted server-side (B6.1.2) — nothing ever serves HEIC back out. */
export const UPLOAD_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_LOGO_BYTES = 5 * 1024 * 1024;

export const AssetKindSchema = z.enum(['UPLOAD', 'LOGO', 'STOCK', 'IMPORTED']);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const UploadUrlRequestSchema = z
  .object({
    kind: z.enum(['UPLOAD', 'LOGO']),
    mimeType: z.enum(UPLOAD_MIME_TYPES),
    sizeBytes: z.number().int().positive(),
  })
  .refine(
    (request) => request.sizeBytes <= (request.kind === 'LOGO' ? MAX_LOGO_BYTES : MAX_UPLOAD_BYTES),
    {
      message: 'This file is too large',
      path: ['sizeBytes'],
    },
  );
export type UploadUrlRequest = z.infer<typeof UploadUrlRequestSchema>;

/**
 * The new image's id (B6.1.1). Its bytes go to `PUT /projects/:projectId/assets/:assetId/file`, which stores them,
 * then `POST /projects/:projectId/assets` confirms it. (Until 2026-12-07 the browser posted them straight to storage
 * as a form, which R2 refuses.)
 */
export const UploadUrlResponseSchema = z.object({ assetId: z.string().min(1) });
export type UploadUrlResponse = z.infer<typeof UploadUrlResponseSchema>;

export const ConfirmUploadRequestSchema = z.object({ assetId: z.string().min(1) });

/** `PENDING` files over 3 MB process in the worker (B6.1.3) — the client polls `GET .../assets` until it
 * flips to `READY` (or `FAILED`). Files under 3 MB come back `READY` from the confirm call itself. */
export const AssetStatusSchema = z.enum(['PENDING', 'READY', 'FAILED']);
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

export const AssetSchema = z.object({
  id: z.string().min(1),
  kind: AssetKindSchema,
  status: AssetStatusSchema.default('READY'),
  /** `null` until processing finishes — a `PENDING` (or `FAILED`) row has no servable URL yet. */
  url: z.url().nullable(),
  mimeType: z.string(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  alt: z.string().nullable(),
  /** Dominant colors for logos (B6.2.3). */
  palette: z
    .array(z.string().regex(/^#[0-9a-f]{6}$/i))
    .max(5)
    .default([]),
  createdAt: z.iso.datetime({ offset: true }),
});
export type Asset = z.infer<typeof AssetSchema>;

export const AssetListSchema = z.object({
  items: z.array(AssetSchema),
  nextCursor: z.string().nullable(),
});
export type AssetList = z.infer<typeof AssetListSchema>;

/** Pexels search result (B6.4.2) — not yet imported as a project `Asset`. */
export const StockPhotoSchema = z.object({
  id: z.string().min(1),
  thumbUrl: z.url(),
  previewUrl: z.url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  avgColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  alt: z.string(),
  photographer: z.string(),
  photographerUrl: z.url(),
  pexelsUrl: z.url(),
});
export type StockPhoto = z.infer<typeof StockPhotoSchema>;

export const StockPhotoSearchRequestSchema = z.object({
  query: z.string().trim().min(1).max(100),
  orientation: z.enum(['landscape', 'portrait', 'square']).optional(),
  size: z.enum(['small', 'medium', 'large']).optional(),
});
export type StockPhotoSearchRequest = z.infer<typeof StockPhotoSearchRequestSchema>;

export const StockPhotoSearchResponseSchema = z.object({
  items: z.array(StockPhotoSchema),
  /** True when results came from cache/library because the Pexels rate limit is close (B6.4.1). */
  degraded: z.boolean().default(false),
});
export type StockPhotoSearchResponse = z.infer<typeof StockPhotoSearchResponseSchema>;

export const ImportStockPhotoRequestSchema = z.object({ stockPhotoId: z.string().min(1) });

/** SITE-IMAGES-PLAN J4: an image the owner pastes a link to in Edit content. */
export const ImportImageLinkRequestSchema = z.object({
  url: z.url().max(2048),
  alt: z.string().max(160).optional(),
});
export type ImportImageLinkRequest = z.infer<typeof ImportImageLinkRequestSchema>;
/** A Pexels link is used directly (`source: 'pexels'`, no asset); any other image is downloaded into the media
 * library like an upload (`source: 'upload'`). `src` goes into the site as is. */
export const ImportImageLinkResponseSchema = z.object({
  src: z.url(),
  alt: z.string(),
  source: z.enum(['pexels', 'upload']),
  assetId: z.string().nullable(),
});
export type ImportImageLinkResponse = z.infer<typeof ImportImageLinkResponseSchema>;
