import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';
import { useAuthStore } from './auth-store';
import { useLogout } from './hooks';

function LogoutButton() {
  const logout = useLogout();
  return (
    <button type="button" onClick={() => logout.mutate()}>
      Log out
    </button>
  );
}

function renderWithLogout() {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(['projects'], { cached: true });
  const router = createMemoryRouter(
    [
      { path: '/', element: <LogoutButton /> },
      { path: '/login', element: <h1>Login page</h1> },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { queryClient, router };
}

describe('useLogout', () => {
  it('clears the session and cache, then goes to login', async () => {
    useAuthStore.getState().setSession(testSession);
    const { queryClient, router } = renderWithLogout();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Log out' }));

    expect(await screen.findByRole('heading', { name: 'Login page' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(queryClient.getQueryData(['projects'])).toBeUndefined();
  });

  it('still signs out locally when the server call fails', async () => {
    server.use(http.post(apiUrl('/auth/logout'), () => HttpResponse.error()));
    useAuthStore.getState().setSession(testSession);
    renderWithLogout();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Log out' }));

    expect(await screen.findByRole('heading', { name: 'Login page' })).toBeInTheDocument();
    expect(useAuthStore.getState().status).toBe('anonymous');
  });
});
