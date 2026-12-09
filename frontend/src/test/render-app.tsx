import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { AppProviders } from '@/app/providers';
import { createRoutes } from '@/app/router';
import { createTestQueryClient } from './render';

/** Renders the full route tree at `path` (no AuthProvider: seed the auth store in the test). */
export function renderApp(path: string) {
  const queryClient = createTestQueryClient();
  const router = createMemoryRouter(createRoutes(queryClient), { initialEntries: [path] });
  render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return {
    router,
    queryClient,
    url: () => `${router.state.location.pathname}${router.state.location.search}`,
  };
}
