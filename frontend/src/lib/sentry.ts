import * as Sentry from '@sentry/react';
import { useEffect } from 'react';
import {
  type createBrowserRouter,
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from 'react-router';
import { useAuthStore } from '@/features/auth/auth-store';
import { env } from './env';
import { scrubBreadcrumb, scrubEvent } from './sentry-scrub';

let sentryEnabled = false;

/** Initializes Sentry only when a DSN is configured. Call before creating the router. */
export function initSentry() {
  if (!env.VITE_SENTRY_DSN) {
    return;
  }

  Sentry.init({
    dsn: env.VITE_SENTRY_DSN,
    environment: env.VITE_APP_ENV,
    release: import.meta.env.VITE_RELEASE,
    sendDefaultPii: false,
    // Browser tracing also records web vitals (LCP, INP, CLS). The v7 integration works with React Router 8's data router.
    integrations: [
      Sentry.reactRouterV7BrowserTracingIntegration({
        useEffect,
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
      }),
    ],
    tracesSampleRate: 0.1,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
  sentryEnabled = true;

  // Tag errors with the owner's id only; never email.
  useAuthStore.subscribe((state) => Sentry.setUser(state.user ? { id: state.user.id } : null));
}

export function wrapCreateBrowserRouter(
  create: typeof createBrowserRouter,
): typeof createBrowserRouter {
  return sentryEnabled
    ? (Sentry.wrapCreateBrowserRouterV7(create) as typeof createBrowserRouter)
    : create;
}

export function reportError(error: unknown) {
  if (sentryEnabled) {
    Sentry.captureException(error);
  } else if (import.meta.env.DEV) {
    console.error(error);
  }
}
