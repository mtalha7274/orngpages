import './styles/globals.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { EDITION } from '@edition';
import { setEdition } from './edition/registry';
import { EnvErrorScreen } from './app/errors/EnvErrorScreen';
import { AuthProvider } from './features/auth/AuthProvider';
import { AppProviders } from './app/providers';
import { reloadForNewRelease } from './app/errors/route-errors';
import { createAppRouter } from './app/router';
import { listenForInstallPrompt } from './features/alerts/install-prompt';
import { registerServiceWorker } from './features/alerts/push';
import { EventsProvider } from './features/events/EventsProvider';
import { loginPathFor } from './features/auth/next-path';
import { setSessionExpiredHandler } from './lib/api/http';
import { envError } from './lib/env';
import { createQueryClient } from './lib/query-client';
import { revealApp } from './lib/prerender-handoff';
import { initSentry } from './lib/sentry';

// OPEN-SOURCE-PLAN OS1.3.7: the hosted product's pages and pieces, or none (self-hosted), before anything renders.
setEdition(EDITION);

const container = document.getElementById('root');
if (!container) {
  throw new Error('Missing #root element');
}
const root = createRoot(container);

if (envError) {
  revealApp();
  root.render(
    <StrictMode>
      <EnvErrorScreen message={envError} />
    </StrictMode>,
  );
} else {
  initSentry();
  // Vite's own signal that a lazy file failed to load, usually a tab opened before a release.
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewRelease()) event.preventDefault();
  });
  listenForInstallPrompt();
  registerServiceWorker();

  const queryClient = createQueryClient();
  const router = createAppRouter(queryClient);
  setSessionExpiredHandler(() => {
    queryClient.clear();
    void router.navigate(loginPathFor(router.state.location), { replace: true });
  });

  root.render(
    <StrictMode>
      <AppProviders queryClient={queryClient}>
        <AuthProvider>
          <EventsProvider>
            <RouterProvider router={router} />
          </EventsProvider>
        </AuthProvider>
      </AppProviders>
    </StrictMode>,
  );
}
