import { PACKAGE_PART_BYTES } from '@repo/shared';
import type { INestApplication } from '@nestjs/common';
import { raw, type Request, type Response } from 'express';

/** SELF-HOSTED-TO-HOSTED OS6.14: one part of an imported project file. */
export const PACKAGE_PART_PATH = '/api/v1/project-imports/:id/parts/:n';

/**
 * The raw body of `PUT …/parts/:n`, up to one part (50 MB), ahead of Nest's JSON parser; over it, a JSON 413. Used by
 * `main.ts` and the integration tests' app alike.
 */
export function applyPackagePartParser(app: INestApplication): void {
  const parser = raw({ type: () => true, limit: PACKAGE_PART_BYTES + 1024 });
  app.use(
    PACKAGE_PART_PATH,
    function packagePartRaw(req: Request, res: Response, next: (error?: unknown) => void) {
      if (req.method !== 'PUT') {
        next();
        return;
      }
      parser(req, res, (error?: unknown) => {
        if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
          res.status(413).json({
            error: {
              code: 'PAYLOAD_TOO_LARGE',
              message: 'A part of the file was too big. Try the import again.',
            },
          });
          return;
        }
        next(error);
      });
    },
  );
}
