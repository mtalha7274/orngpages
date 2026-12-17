import { MAX_UPLOAD_BYTES } from '@repo/shared/assets';
import type { INestApplication } from '@nestjs/common';
import { raw, type Request, type Response } from 'express';

/**
 * An image's bytes, sent to our API, which stores them (you, 2026-12-07: R2 refuses the browser form uploads the
 * dashboard used, "Presigned post requests are not yet implemented", so every upload failed in production).
 */
export const ASSET_FILE_PATH = '/api/v1/projects/:projectId/assets/:assetId/file';
/** YOUR-AI-PLAN YA1.2: an image attached to a message for the owner's AI, sent the same way. */
export const LOG_IMAGE_PATH = '/api/v1/projects/:projectId/log/attachments/image';

/**
 * The raw body of `PUT …/assets/:assetId/file`, up to the largest upload (10 MB), ahead of Nest's JSON parser. Over
 * it: a JSON 413 the dashboard can show. Used by `main.ts` and the integration tests' app alike.
 */
export function applyAssetUploadParser(app: INestApplication): void {
  const parser = raw({ type: () => true, limit: MAX_UPLOAD_BYTES });
  app.use(
    [ASSET_FILE_PATH, LOG_IMAGE_PATH],
    function assetUploadRaw(req: Request, res: Response, next: (error?: unknown) => void) {
      if (req.method !== 'PUT') {
        next();
        return;
      }
      parser(req, res, (error?: unknown) => {
        if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
          res.status(413).json({
            error: {
              code: 'PAYLOAD_TOO_LARGE',
              message: 'This image is too large. Try a smaller one.',
            },
          });
          return;
        }
        next(error);
      });
    },
  );
}
