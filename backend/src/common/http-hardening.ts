import compression from 'compression';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** helmet + gzip compression, applied to every HTTP process (B1.3.5). SSE responses are never compressed —
 * compression buffers output, which defeats streaming and can stall a chat/notifications stream entirely.
 * `ownCsp`: the process sets a Content-Security-Policy on every response itself (the sites host, per site), so
 * helmet's default must not be sent. A response the app forgets to cover, such as an early `304`, would otherwise
 * go out with helmet's policy, and browsers apply it to the cached page (SITE-IMAGES-PLAN J1). */
export function applyHttpHardening(
  app: NestExpressApplication,
  options: { ownCsp?: boolean } = {},
): void {
  app.use(helmet(options.ownCsp ? { contentSecurityPolicy: false } : undefined));
  app.use(
    compression({
      filter: (req: Request, res: Response) => {
        if (
          req.headers.accept === 'text/event-stream' ||
          res.getHeader('Content-Type') === 'text/event-stream'
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );
  app.set('trust proxy', 1);
}
