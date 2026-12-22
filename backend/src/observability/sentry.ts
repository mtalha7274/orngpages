import { scrubSecrets } from '@repo/shared/app';
import * as Sentry from '@sentry/node';
import type { ErrorEvent, EventHint } from '@sentry/node';

let initialized = false;

const SENSITIVE_HEADERS = [
  'authorization',
  'cookie',
  'set-cookie',
  'stripe-signature',
  // CE5.11: GitHub's webhook signature.
  'x-hub-signature-256',
  // EXTERNAL-BACKEND-PLAN EB6.3: Supabase's.
  'webhook-signature',
];

/** Mirrors `logger.module.ts`'s pino redaction list (B1.3.1) — an event bound for Sentry gets the same
 * treatment as a log line: strip auth headers/cookies, and never forward a user's email (B14.2.1's "PII
 * scrubbing"), matching the frontend's own `sentry-scrub.ts` policy of tagging only `user.id`. */
function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request?.headers) {
    for (const header of SENSITIVE_HEADERS) {
      delete event.request.headers[header];
      delete event.request.headers[header.toUpperCase()];
    }
  }
  if (event.request?.data && typeof event.request.data === 'object') {
    const data = event.request.data as Record<string, unknown>;
    for (const key of [
      'password',
      'currentPassword',
      'newPassword',
      'token',
      'accessToken',
      'refreshToken',
      // DY4.2: owners' Stripe keys and signing secrets.
      'key',
      'secret',
      // CODE-EXPORT-PLAN CE5.11: GitHub's OAuth code and our one-time connect state.
      'code',
      'state',
      // AI-KEYS-PLAN AK0.7: what a visitor or a key sent to the AI is never kept, Sentry included.
      'text',
      'image',
      'history',
      'messages',
      // EB6.3: a visitor's address and their sign-in link.
      'user',
      'email_data',
    ]) {
      if (key in data) {
        data[key] = '[redacted]';
      }
    }
  }
  if (event.user) {
    event.user = { id: event.user.id };
  }
  // CODE-EXPORT-PLAN CE3.3: a one-time download link's token is the link itself.
  if (event.request?.url) {
    event.request.url = event.request.url.replace(/(\/code-export\/)[^/?#]+/, '$1[redacted]');
  }
  // DY4.2: a key that slipped into an error message or breadcrumb never leaves the server.
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) {
      exception.value = scrubSecrets(exception.value).text;
    }
  }
  if (event.message) {
    event.message = scrubSecrets(event.message).text;
  }
  return event;
}

/** B14.2.1: called once at the top of each process entrypoint (`main.ts`/`main-worker.ts`/`main-sites.ts`),
 * before Nest bootstraps, so startup failures are captured too. A no-op when `SENTRY_DSN` isn't set (local
 * dev, or this sandbox — there's no funded Sentry project to verify delivery against here). */
export function initSentry(processName: 'api' | 'worker' | 'sites' | 'apps'): void {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    return;
  }
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? 'development',
    tracesSampleRate: 0.1,
    sendDefaultPii: false,
    beforeSend: (event: ErrorEvent, _hint: EventHint) => scrubEvent(event),
  });
  Sentry.setTag('process', processName);
  initialized = true;

  process.on('uncaughtException', (error) => {
    Sentry.captureException(error);
  });
  process.on('unhandledRejection', (reason) => {
    Sentry.captureException(reason);
  });
}

/** Safe to call unconditionally — a no-op when Sentry was never initialized (no DSN configured). */
export function captureException(error: unknown): void {
  if (!initialized) {
    return;
  }
  Sentry.captureException(error);
}
