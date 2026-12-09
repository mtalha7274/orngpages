import 'reflect-metadata';
import express from 'express';
import { Logger as PinoLogger } from 'nestjs-pino';
import { type DynamicModule, Logger, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { runProcess } from '../common/run-process';
import { applyHttpHardening } from '../common/http-hardening';
import { STRIPE_WEBHOOK_PATH } from '../apps/app-api/stripe-webhook.controller';
import { AppConfigService } from '../config/app-config.service';
import { initSentry } from '../observability/sentry';
import { requestContextMiddleware } from '../observability/request-context.middleware';
import { httpMetrics, metricsHandler } from '../observability/metrics';
import type { Request, Response } from 'express';
import { request as httpRequest } from 'node:http';

/** `POST /_forms/contact`'s only body — every other route on this process is a GET/HEAD with none (B11.1.1:
 * 32 KB cap). Nest's default body parser (100 KB) is disabled in favor of this smaller, explicit one. */
const FORM_BODY_LIMIT = '32kb';

/**
 * OPEN-SOURCE-PLAN OS1.3.6: starts the sites process; `rootFor` gives the root module, with the App API in it when
 * `APP_API_IN_SITES` is on (DY1.5, development).
 */
export function startSites(rootFor: (withAppApi: boolean) => Type | DynamicModule): void {
  initSentry('sites');
  void runProcess('sites', async () => {
    // DY1.5: the env files are loaded by `node --env-file` before this runs, so the flag can pick the root module.
    const withAppApi = ['true', '1', 'yes'].includes(
      (process.env.APP_API_IN_SITES ?? '').toLowerCase(),
    );
    const app = await NestFactory.create<NestExpressApplication>(rootFor(withAppApi), {
      abortOnError: false,
      bufferLogs: true,
      bodyParser: false,
    });
    // AI-KEYS-PLAN AK9.2: in development, a live site's AI calls go on to the api as Caddy sends them in production
    // (the model and credits live there). Raw, before any body parser.
    if (withAppApi) {
      const { API_PORT } = app.get(AppConfigService).get('core');
      app.use('/_api/v1/ai', (req: Request, res: Response) => {
        const upstream = httpRequest(
          {
            host: '127.0.0.1',
            port: API_PORT,
            method: req.method,
            path: req.originalUrl,
            headers: { ...req.headers, 'x-forwarded-for': req.ip ?? '' },
          },
          (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
          },
        );
        upstream.on('error', () => {
          if (!res.headersSent)
            res.status(502).json({ error: { code: 'busy', message: 'AI is busy right now.' } });
        });
        req.pipe(upstream);
      });
    }
    // DY4.6: Stripe signs the exact bytes it sends; the webhook needs them unparsed (and json then skips them).
    app.use(STRIPE_WEBHOOK_PATH, express.raw({ type: () => true, limit: '256kb' }));
    app.use('/_api/v1/files', express.json({ limit: '2mb' }));
    app.use(express.json({ limit: FORM_BODY_LIMIT }));
    app.use(express.urlencoded({ extended: false, limit: FORM_BODY_LIMIT }));
    app.useLogger(app.get(PinoLogger));
    app.enableShutdownHooks();
    applyHttpHardening(app, { ownCsp: true });
    app.use(requestContextMiddleware);
    app.use(httpMetrics('sites'));
    // Under `/_internal/` so no published page path can collide with it.
    app.use('/_internal/metrics', (req: Request, res: Response) => void metricsHandler(req, res));

    const { SITES_PORT } = app.get(AppConfigService).get('core');
    await app.listen(SITES_PORT);
    Logger.log(`Sites host listening on http://localhost:${SITES_PORT}`, 'sites');
  });
}
