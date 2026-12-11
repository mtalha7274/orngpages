import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithContext } from './request-context';

/** B14.2.2: opens the async-local request context as early as possible — registered via `app.use()` right
 * after `NestFactory.create()`, so it runs after `nestjs-pino`'s own middleware has already stamped `req.id`
 * (that middleware is wired through `AppLoggerModule`'s `NestModule.configure()`, applied during module init,
 * which finishes before this line runs). `JwtAuthGuard`/`ProjectAccessGuard` fill in `userId`/`projectId` once
 * they're known; `logger.module.ts`'s pino `mixin` reads all of it back out onto every log line. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const requestId = req.id;
  const value =
    typeof requestId === 'string' || typeof requestId === 'number'
      ? String(requestId)
      : randomUUID();
  runWithContext({ requestId: value }, next);
}
