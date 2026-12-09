import type { NestApplicationOptions, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response } from 'express';
import { STRIPE_WEBHOOK_PATH } from './apps/app-api/stripe-webhook.controller';
import { applyHttpHardening } from './common/http-hardening';
import { httpMetrics, metricsHandler } from './observability/metrics';
import { requestContextMiddleware } from './observability/request-context.middleware';

/** App API requests are small (a sign-in, a record, a cart). */
const BODY_LIMIT = '2mb';

/**
 * The `apps` process, set up and initialised. Its middleware goes in before `init`: Nest mounts the routes at init,
 * and Express runs middleware in the order it was added, so anything added after never reaches a route. (Added after,
 * the first production run parsed no JSON body at all, so every sign-in and write failed, 2026-10-18.)
 */
export async function createAppsApp(
  module: Type<unknown>,
  options: NestApplicationOptions = {},
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(module, {
    abortOnError: false,
    bufferLogs: true,
    ...options,
    bodyParser: false,
  });
  // DY4.6: Stripe signs the exact bytes it sends; the webhook needs them unparsed (and json then skips them).
  app.use(STRIPE_WEBHOOK_PATH, express.raw({ type: () => true, limit: '256kb' }));
  app.use(express.json({ limit: BODY_LIMIT }));
  applyHttpHardening(app, { ownCsp: true });
  app.use(requestContextMiddleware);
  app.use(httpMetrics('apps'));
  app.use('/_internal/metrics', (req: Request, res: Response) => void metricsHandler(req, res));
  app.enableShutdownHooks();
  await app.init();
  return app;
}
