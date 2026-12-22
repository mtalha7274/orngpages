import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import type { EnvGroup } from '../../config/env.schema';
import { getContext } from '../../observability/request-context';

/** Our `LOG_LEVEL` values follow Nest's own naming; pino doesn't have `log` or `verbose`. */
const PINO_LEVELS: Record<EnvGroup<'core'>['LOG_LEVEL'], string> = {
  fatal: 'fatal',
  error: 'error',
  warn: 'warn',
  log: 'info',
  debug: 'debug',
  verbose: 'trace',
};

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.tokenHash',
  '*.accessToken',
  '*.refreshToken',
  // Lead PII (B1.3.1): logs describe requests, not customer data.
  '*.email',
  '*.phone',
  // DY4.2: owners' Stripe keys and webhook signing secrets (request bodies of Settings → Store → Card payments).
  '*.key',
  '*.secret',
  'req.headers["stripe-signature"]',
  // CODE-EXPORT-PLAN CE5.11: GitHub's webhook signature.
  'req.headers["x-hub-signature-256"]',
  'req.headers["webhook-signature"]',
];

/**
 * Some URLs carry bearer tokens: invitation paths (`/project-transfers/<token>`), app sign-in links (`?token=`) and
 * buyers' order links (`?t=`), and the one-time code of a sign-in elsewhere (`?code=`: Google, GitHub, Supabase). Logs
 * keep the route but not the token.
 */
// CODE-EXPORT-PLAN CE3.3: one-time download links (`/code-export/<token>`) too.
const HAS_URL_SECRET = /\/project-transfers\/|\/code-export\/|[?&](?:token|t|code|state)=/;
const URL_SECRETS =
  /(\/project-transfers\/|\/code-export\/)[^/?]+|([?&](?:token|t|code|state)=)[^&#]*/g;

export function redactUrlSecrets(url: string): string {
  return url.replace(
    URL_SECRETS,
    (_match, path?: string, param?: string) => `${path ?? param}[redacted]`,
  );
}

interface LoggedRequest {
  url?: string;
  headers?: Record<string, unknown>;
  [key: string]: unknown;
}

/** The request as it's logged: no secret in its address, nor in the page it came from (the `Referer` header). */
export function redactRequest(req: LoggedRequest): LoggedRequest {
  const referer = req.headers?.referer;
  return {
    ...req,
    ...(req.url && HAS_URL_SECRET.test(req.url)
      ? { url: redactUrlSecrets(req.url), params: undefined, query: undefined }
      : {}),
    ...(typeof referer === 'string' && HAS_URL_SECRET.test(referer)
      ? { headers: { ...req.headers, referer: redactUrlSecrets(referer) } }
      : {}),
  };
}

interface LoggedResponse {
  headers?: Record<string, unknown>;
  [key: string]: unknown;
}

/** The answer as it's logged: a redirect's address can carry the same secrets (a sign-in email's link, EB6.6). */
export function redactResponse(res: LoggedResponse): LoggedResponse {
  const location = res.headers?.location;
  return typeof location === 'string' && HAS_URL_SECRET.test(location)
    ? { ...res, headers: { ...res.headers, location: redactUrlSecrets(location) } }
    : res;
}

@Module({
  imports: [
    AppConfigModule.forRoot({ requiredGroups: [] }),
    PinoLoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const { NODE_ENV, LOG_LEVEL } = config.get('core');
        return {
          pinoHttp: {
            level: PINO_LEVELS[LOG_LEVEL],
            // Tokens in URLs stay out of logs, along with the params and query that repeat them.
            serializers: {
              req: redactRequest,
              res: redactResponse,
            },
            genReqId: (req) =>
              (req as { headers: Record<string, string> }).headers['x-request-id'] || randomUUID(),
            // B14.2.2: merges the current request's async-local context (requestId, userId once
            // JwtAuthGuard sets it, projectId once ProjectAccessGuard sets it) onto every log line emitted
            // during that request — not just pino-http's own request/response lines — without threading it
            // through every individual `Logger.log()` call by hand.
            mixin: () => getContext(),
            redact: { paths: REDACT_PATHS, censor: '[redacted]' },
            transport:
              NODE_ENV === 'development'
                ? { target: 'pino-pretty', options: { singleLine: true } }
                : undefined,
            // tls-ask carries TLS_ASK_SECRET in its query (Caddy can't send headers) and logs its own denials.
            autoLogging: {
              ignore: (req) =>
                req.url === '/api/v1/health' || (req.url ?? '').startsWith('/_internal/tls-ask'),
            },
          },
        };
      },
    }),
  ],
  exports: [PinoLoggerModule],
})
export class AppLoggerModule {}
