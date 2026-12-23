import type { QueryClient } from '@tanstack/react-query';
import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { createBrowserRouter, redirect, type RouteObject } from 'react-router';
import {
  RequireAuth,
  RequireGuest,
  requireAuthMiddleware,
  requireGuestMiddleware,
} from '@/features/auth/guards';
import { IntegrationLayout } from '@/features/integrations/IntegrationLayout';
import { integrationPath } from '@/features/integrations/paths';
import { supabaseCallbackLoader } from '@/features/backend/connect';
import {
  newProjectLoader,
  requireIntakeDoneLoader,
  startOnboardingLoader,
} from '@/features/onboarding/loaders';
import { requireProjectOwner } from '@/features/projects/guards';
import type { RouteHandle } from '@/hooks/use-document-title';
import { wrapCreateBrowserRouter } from '@/lib/sentry';
import { edition } from '@/edition/registry';
import { ownerHomeLoader } from '@/features/projects/home-redirect';
import { NotFound } from './errors/NotFound';
import { RootErrorBoundary } from './errors/RootErrorBoundary';
import { RouteError } from './errors/RouteError';
import { AppShell } from '@/features/app-shell/AppShell';
import { AppLayout } from './layouts/AppLayout';
import { BuilderLayout } from './layouts/BuilderLayout';
import { RootLayout } from './RootLayout';

// The account screens share the public pages' look (fonts, photo), so it loads only when one opens.
const authLayout = async () => ({ Component: (await import('./layouts/AuthLayout')).AuthLayout });
const accountLayout = async () => ({
  Component: (await import('./layouts/AccountLayout')).AccountLayout,
});

const setupLayout = async () => ({
  Component: (await import('./layouts/SetupLayout')).SetupLayout,
});

const title = (value: string): RouteHandle => ({ title: value });

/** A child route whose parent already draws everything (the builder's Preview view). */
function Nothing() {
  return null;
}

// Gives the guard middleware a data request to wrap on every guarded navigation.
const guardLoader = () => null;

/** Route tree from FRONTEND-PLAN §5. Screens are lazy-loaded route modules. */
export function createRoutes(queryClient: QueryClient): RouteObject[] {
  const hosted = edition().routes;
  const rootRoutes = hosted.root(queryClient);
  const devRoutes: RouteObject[] = import.meta.env.DEV
    ? [
        {
          path: 'dev/sections',
          handle: title('Section gallery'),
          lazy: () => import('@/routes/dev/sections'),
        },
      ]
    : [];

  return [
    {
      id: 'root',
      Component: RootLayout,
      ErrorBoundary: RootErrorBoundary,
      // Splash while the boot-time session check and first loaders run.
      HydrateFallback: FullPageSpinner,
      children: [
        // OPEN-SOURCE-PLAN OS1.3.7: the edition's own pages (hosted: the marketing site, its landing page at `/`,
        // pricing, legal, checkout). Without a landing page, `/` opens the owner's site (signed out: the login).
        ...rootRoutes,
        ...(rootRoutes.some((route) => route.index)
          ? []
          : [{ index: true, loader: ownerHomeLoader(queryClient) }]),
        {
          middleware: [requireGuestMiddleware],
          loader: guardLoader,
          Component: RequireGuest,
          children: [
            {
              lazy: authLayout,
              children: [
                {
                  path: 'signup',
                  handle: title('Sign up'),
                  lazy: () => import('@/routes/auth/signup'),
                },
                {
                  path: 'login',
                  handle: title('Log in'),
                  lazy: () => import('@/routes/auth/login'),
                },
                {
                  path: 'check-email',
                  handle: title('Check your inbox'),
                  lazy: () => import('@/routes/auth/check-email'),
                },
                {
                  path: 'forgot-password',
                  handle: title('Reset your password'),
                  lazy: () => import('@/routes/auth/forgot-password'),
                },
                {
                  path: 'reset-password',
                  handle: title('Choose a new password'),
                  lazy: () => import('@/routes/auth/reset-password'),
                },
              ],
            },
          ],
        },
        {
          // ORNGBOT-AUTH-PLAN BS5.1: OrngBot signs people in itself now; old links go to its sign-in.
          path: 'connect/orngbot',
          handle: title(`Continue to ${ASSISTANT_PRODUCT_NAME}`),
          lazy: () => import('@/routes/connect-orngbot'),
        },
        {
          lazy: authLayout,
          children: [
            {
              path: 'transfers/:token',
              handle: title('Project invitation'),
              lazy: () => import('@/routes/transfers'),
            },
            {
              path: 'verify-email',
              handle: title('Verify your email'),
              lazy: () => import('@/routes/auth/verify-email'),
            },
            {
              // ANALYTICS-SEO-PLAN AS8.4: where "Continue with Google" lands.
              path: 'auth/google/done',
              handle: title('Signing in'),
              lazy: () => import('@/routes/auth/google-done'),
            },
            ...hosted.auth,
          ],
        },
        {
          id: 'authenticated',
          middleware: [requireAuthMiddleware],
          loader: guardLoader,
          Component: RequireAuth,
          children: [
            {
              // The steps after sign-up fill the screen, without the sidebar (EXTERNAL-BACKEND-PLAN EB6.8).
              path: 'onboarding',
              lazy: setupLayout,
              children: [
                {
                  // Connect your own AI, or skip (you, 2026-12-07).
                  path: 'connect',
                  handle: title('Connect your AI'),
                  lazy: () => import('@/routes/onboarding/connect-ai'),
                },
                {
                  // Then your own Supabase, or later.
                  path: 'supabase',
                  handle: title('Connect Supabase'),
                  lazy: () => import('@/routes/onboarding/supabase'),
                },
                {
                  path: 'start',
                  handle: title('Start building'),
                  lazy: () => import('@/routes/onboarding/start'),
                },
              ],
            },
            {
              // BU7: every signed-in page sits beside the sidebar.
              Component: AppShell,
              children: [
                {
                  path: 'onboarding',
                  children: [
                    { index: true, loader: startOnboardingLoader(queryClient) },
                    {
                      path: 'new',
                      loader: newProjectLoader(queryClient),
                      handle: title('New project'),
                      lazy: () => import('@/routes/projects/new'),
                    },
                    ...hosted.onboarding(queryClient),
                  ],
                },
                {
                  id: 'project',
                  path: 'projects/:projectId',
                  loader: requireProjectOwner(queryClient),
                  ErrorBoundary: RouteError,
                  children: [
                    {
                      Component: BuilderLayout,
                      children: [
                        {
                          // Switching between Preview and the project panel keeps the preview loaded.
                          loader: requireIntakeDoneLoader(queryClient),
                          lazy: () => import('@/routes/projects/builder'),
                          children: [
                            { index: true, handle: title('Builder'), Component: Nothing },
                            {
                              // CODE-EXPORT-PLAN CE1.1: the Code view (its own lazy chunk, with the editor).
                              path: 'code',
                              handle: title('Code'),
                              lazy: () => import('@/routes/projects/code'),
                            },
                            {
                              // OPEN-SOURCE-PLAN OS5: a shell in the project's folder (self-hosted only).
                              path: 'terminal',
                              handle: title('Terminal'),
                              lazy: () => import('@/routes/projects/terminal'),
                            },
                            {
                              path: 'settings',
                              handle: title('Settings'),
                              lazy: () => import('@/routes/projects/settings'),
                            },
                            {
                              // STORE-REMOVAL-PLAN SX2: the Store tab is gone; old links open the project.
                              path: 'store/:view?',
                              loader: ({ params }) => redirect(`/projects/${params.projectId}`),
                            },
                            {
                              // Cloud: the project's tables. `database/products` and `database/orders` (links from
                              // 2026-10-15 to 2026-10-17) forward to the Store.
                              path: 'database/:collection?',
                              handle: title('Database'),
                              lazy: () => import('@/routes/projects/database'),
                            },
                            {
                              // ANALYTICS-SEO-PLAN AS3.3: visits, sources and what visitors did.
                              path: 'analytics',
                              handle: title('Analytics'),
                              lazy: () => import('@/routes/projects/analytics'),
                            },
                            {
                              // The chatbot is under Integrations since 2026-12-23 (EB6.17); old links still open it.
                              path: 'chatbot/:view?',
                              loader: ({ params }) =>
                                redirect(integrationPath(params.projectId!, 'chatbot')),
                            },
                            {
                              // AI-KEYS-PLAN AK7: AI inside the app and its keys.
                              path: 'ai',
                              handle: title('AI'),
                              lazy: () => import('@/routes/projects/ai'),
                            },
                            {
                              // AS4.3: how the site shows up on Google and in AI answers, and what to fix.
                              path: 'seo',
                              handle: title('SEO & AI search'),
                              lazy: () => import('@/routes/projects/seo'),
                            },
                            {
                              // The Leads tab: contact form messages (restored 2026-10-17).
                              path: 'contacts',
                              handle: title('Leads'),
                              lazy: () => import('@/routes/projects/contacts'),
                              children: [
                                {
                                  path: ':contactId',
                                  lazy: () => import('@/routes/projects/contact-detail'),
                                },
                              ],
                            },
                            {
                              // EXTERNAL-BACKEND-PLAN EB6.17: the owner's own accounts: Supabase and GitHub.
                              path: 'integrations',
                              children: [
                                {
                                  index: true,
                                  handle: title('Integrations'),
                                  lazy: () => import('@/routes/projects/integrations'),
                                },
                                {
                                  Component: IntegrationLayout,
                                  children: [
                                    {
                                      path: 'supabase',
                                      handle: title('Supabase'),
                                      lazy: () => import('@/routes/projects/integrations-supabase'),
                                    },
                                    {
                                      path: 'github',
                                      handle: title('GitHub'),
                                      lazy: () => import('@/routes/projects/integrations-github'),
                                    },
                                    {
                                      // ORNGBOT-CONNECT-PLAN OC2.4: the owner's chatbot, and its chat on the site.
                                      path: 'chatbot',
                                      handle: title(ASSISTANT_PRODUCT_NAME),
                                      lazy: () => import('@/routes/projects/integrations-chatbot'),
                                    },
                                  ],
                                },
                              ],
                            },
                            {
                              // Links sent until 2026-12-23 (emails, connected AIs).
                              path: 'backend',
                              loader: ({ params }) =>
                                redirect(integrationPath(params.projectId!, 'supabase')),
                            },
                            {
                              path: 'secrets',
                              handle: title('Secrets'),
                              lazy: () => import('@/routes/projects/secrets'),
                            },
                            {
                              // CAPABILITIES-PLAN CB4: the app's visitor accounts, once Users is on.
                              path: 'users',
                              handle: title('Users'),
                              lazy: () => import('@/routes/projects/users'),
                            },
                            {
                              // CB10: what visitors uploaded, once File storage is on.
                              path: 'files',
                              handle: title('Files'),
                              lazy: () => import('@/routes/projects/files'),
                            },
                            {
                              path: 'domain',
                              loader: ({ params }) =>
                                redirect(`/projects/${params.projectId}/settings#domains`),
                            },
                          ],
                        },
                      ],
                    },
                    {
                      path: 'start',
                      handle: title('New project'),
                      lazy: () => import('@/routes/projects/start'),
                    },
                    ...hosted.project,
                    ...['home', 'history', 'versions'].map((path) => ({
                      path,
                      loader: ({ params }: { params: { projectId?: string } }) =>
                        redirect(`/projects/${params.projectId}`),
                    })),
                    // Older links to a store's orders and products (emails and alerts) open the project: the store is
                    // gone (STORE-REMOVAL-PLAN SX2).
                    ...['orders', 'products'].map((path) => ({
                      path,
                      loader: ({ params }: { params: { projectId?: string } }) =>
                        redirect(`/projects/${params.projectId}`),
                    })),
                  ],
                },
                {
                  Component: AppLayout,
                  children: [
                    {
                      path: 'projects',
                      handle: title('Your projects'),
                      lazy: () => import('@/routes/projects/list'),
                    },
                    ...hosted.app,
                  ],
                },
              ],
            },
            {
              // ORNGBOT-CONNECT-PLAN OC2.2: where the chatbot sends the browser back after "Connect" (signed in).
              // ORNGBOT-REBRAND-PLAN BR1.5: `chatbot`, not the product's name; the old path still answers, for a
              // connection started before the change.
              path: 'connect/chatbot/callback',
              handle: title(`Connecting ${ASSISTANT_PRODUCT_NAME}`),
              lazy: () => import('@/routes/connect-orngbot-callback'),
            },
            {
              path: 'connect/orngbot/callback',
              handle: title(`Connecting ${ASSISTANT_PRODUCT_NAME}`),
              lazy: () => import('@/routes/connect-orngbot-callback'),
            },
            {
              // EXTERNAL-BACKEND-PLAN EB2.1: where Supabase sends the browser back after approving (signed in).
              path: 'connect/supabase/callback',
              handle: title('Connecting Supabase'),
              loader: supabaseCallbackLoader(queryClient),
              lazy: () => import('@/routes/connect-supabase-callback'),
            },
            {
              // CODE-EXPORT-PLAN CE5.2: where GitHub sends the browser back after connecting (signed in).
              path: 'integrations/github/callback',
              handle: title('Connecting GitHub'),
              lazy: () => import('@/routes/integrations/github-callback'),
            },
            {
              // Billing and Account stand on their own, light, outside the editor (OrngBot links here too).
              lazy: accountLayout,
              children: [
                ...hosted.account,
                {
                  path: 'account',
                  handle: title('Account'),
                  lazy: () => import('@/routes/account'),
                },
                {
                  // OPEN-SOURCE-PLAN OS2.2.2: a self-hosted owner's keys (sends others to Account).
                  path: 'keys',
                  handle: title('Keys'),
                  lazy: () => import('@/routes/keys'),
                },
                {
                  // EXTERNAL-BACKEND-PLAN EB5.1: the owner's AI sends them here to connect Supabase.
                  path: 'connect/supabase',
                  handle: title('Connect Supabase'),
                  lazy: () => import('@/routes/connect-supabase'),
                },
                {
                  // MCP-SERVER-PLAN 4.2: an AI tool's consent page (signed in; signed-out owners log in and come back).
                  path: 'oauth/authorize',
                  handle: title('Connect an app'),
                  lazy: () => import('@/routes/oauth-authorize'),
                },
              ],
            },
          ],
        },
        {
          // MCP-SERVER-PLAN 4.8: how to connect an AI tool (public, so it can be linked from anywhere).
          path: 'help/connect-ai-tools',
          handle: title('Connect your AI tools'),
          lazy: () => import('@/routes/help/connect-ai-tools'),
        },
        ...devRoutes,
        { path: '*', Component: NotFound, handle: title('Page not found') },
      ],
    },
  ];
}

export function createAppRouter(queryClient: QueryClient) {
  return wrapCreateBrowserRouter(createBrowserRouter)(createRoutes(queryClient));
}
