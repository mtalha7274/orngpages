import { applyMcpBodyParser } from '../mcp/mcp-body';
import { applyAssetUploadParser } from '../assets/upload-body';
import { API_PREFIX, API_PREFIX_EXCLUDE } from '../common/api-prefix';
import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import { Logger as PinoLogger } from 'nestjs-pino';
import { type DynamicModule, Logger, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ADMIN_TEMPLATES_PATH } from '../admin/admin-templates.controller';
import { CfAccessVerifier } from '../admin/cf-access';
import { PreviewHostService } from '../preview/preview-host.service';
import { applyHttpHardening } from '../common/http-hardening';
import { setupSwagger } from '../common/swagger';
import { runProcess } from '../common/run-process';
import { AppConfigService } from '../config/app-config.service';
import { initSentry } from '../observability/sentry';
import { requestContextMiddleware } from '../observability/request-context.middleware';
import { httpMetrics, metricsHandler, trackQueues } from '../observability/metrics';
import { json, type Request, type Response } from 'express';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';

/** What an edition adds to the api's HTTP setup, before Nest's own parsers (hosted: OrngBot's large page uploads). */
export type ApiSetup = (app: NestExpressApplication) => void;

/**
 * OPEN-SOURCE-PLAN OS1.3.6: starts the api process with a root module: the core's `ApiModule.register(SELF_HOSTED)`
 * (`main.ts`) or the hosted product's `AppModule` (`cloud/main.ts`).
 */
export function startApi(root: Type | DynamicModule, setup?: ApiSetup): void {
  initSentry('api');
  void runProcess('api', async () => {
    const app = await NestFactory.create<NestExpressApplication>(root, {
      abortOnError: false,
      bufferLogs: true,
      // Paddle's webhook verifies its signature against the raw body.
      rawBody: true,
    });
    app.useLogger(app.get(PinoLogger));
    app.setGlobalPrefix(API_PREFIX, { exclude: API_PREFIX_EXCLUDE });
    app.enableShutdownHooks();
    // PREVIEW-PLAN V1: preview hosts (`<label>--preview.ROOT_DOMAIN`) are the builder's real-URL preview, answered before helmet (they
    // set their own CSP and framing rules) and before any API route.
    app.use(app.get(PreviewHostService).middleware());
    void app.get(PreviewHostService).checkDns();
    applyHttpHardening(app);
    app.use(requestContextMiddleware);
    app.use(httpMetrics('api'));
    app.use(cookieParser());
    // TEMPLATES-PLAN: a template upload is a whole site's files in one JSON body (the API's default limit is 100 KB).
    // Wrapped under another name: Nest skips adding its own JSON parser for every route when it already sees a
    // middleware named `jsonParser`, which left every other request with no body.
    const templateUploadParser = json({ limit: '3mb' });
    app.use(
      '/_api/v1/files',
      function appUploadJson(req: Request, res: Response, next: () => void) {
        templateUploadParser(req, res, next);
      },
    );
    app.use(
      `/api/v1/${ADMIN_TEMPLATES_PATH}`,
      function templateUploadJson(req: Request, res: Response, next: () => void) {
        templateUploadParser(req, res, next);
      },
    );
    setup?.(app);
    // MCP-SERVER-PLAN 4.3: the MCP endpoint takes up to 1 MB (a batch of file changes).
    applyMcpBodyParser(app);
    // An uploaded image's bytes (up to 10 MB), which the API stores in R2.
    applyAssetUploadParser(app);
    // CHAT-ATTACHMENTS-PLAN FA3.2: a chat message carries its text files (up to 300,000 characters) in its body. The
    // first message of a new project goes through this same route. Over the limit: a JSON 413 the chat can show.
    const chatMessageParser = json({ limit: '1.5mb' });
    app.use(
      '/api/v1/projects/:projectId/sessions/:sessionId/messages',
      function chatMessageJson(req: Request, res: Response, next: (error?: unknown) => void) {
        chatMessageParser(req, res, (error?: unknown) => {
          if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
            res.status(413).json({
              error: { code: 'PAYLOAD_TOO_LARGE', message: 'These files are too big together.' },
            });
            return;
          }
          next(error);
        });
      },
    );
    // AI-KEYS-PLAN AK3.4, AK4.2: an AI call may carry one photo as a `data:` URL (1.5 MB at most, base64 on top).
    const aiCallParser = json({ limit: '2.5mb' });
    const aiCallJson = (req: Request, res: Response, next: (error?: unknown) => void) => {
      aiCallParser(req, res, (error?: unknown) => {
        if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
          res.status(413).json({
            error: {
              code: 'PAYLOAD_TOO_LARGE',
              message: 'This photo is too large. Try a smaller one.',
            },
          });
          return;
        }
        next(error);
      });
    };
    app.use('/_api/v1/ai', aiCallJson);
    app.use('/api/v1/ai/chat', aiCallJson);
    // CODE-EXPORT-PLAN CE5.7: GitHub's webhook gets its own 1 MB limit (installation events list many repos), with the
    // raw body kept for its signature.
    const githubWebhookParser = json({
      limit: '1mb',
      verify: (req, _res, buffer) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buffer;
      },
    });
    app.use(
      '/api/v1/integrations/github/webhook',
      function githubWebhookJson(req: Request, res: Response, next: () => void) {
        githubWebhookParser(req, res, next);
      },
    );
    // DEPLOY-PLAN H1.13: with Cloudflare Access configured, every admin API call must carry its token, whichever host
    // it came in on.
    const { CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD } = app.get(AppConfigService).get('admin');
    if (CF_ACCESS_TEAM_DOMAIN && CF_ACCESS_AUD) {
      app.use(
        '/api/v1/admin',
        new CfAccessVerifier(CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD).middleware(),
      );
    }
    // B14.2.3: Prometheus scrape endpoint, outside the API prefix (guard it with METRICS_TOKEN in production).
    app.use('/metrics', (req: Request, res: Response) => void metricsHandler(req, res));
    trackQueues(
      Object.values(QUEUE_NAMES).flatMap((name) => {
        try {
          return [app.get<Queue>(getQueueToken(name), { strict: false })];
        } catch {
          return [];
        }
      }),
    );

    const config = app.get(AppConfigService);
    const { APP_URL, NODE_ENV, API_PORT } = config.get('core');
    // ADMIN-PLAN A1.2: the admin dashboard is its own origin (`admin.<domain>`).
    const { ADMIN_URL } = config.get('admin');
    app.enableCors({ origin: [APP_URL, ADMIN_URL], credentials: true });
    setupSwagger(app, NODE_ENV);

    await app.listen(API_PORT);
    Logger.log(`API listening on http://localhost:${API_PORT}/api/v1`, 'api');
  });
}
