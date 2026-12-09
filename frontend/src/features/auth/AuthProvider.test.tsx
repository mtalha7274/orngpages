import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';
import { useAuthStore } from './auth-store';
import { AuthProvider } from './AuthProvider';

function renderProvider() {
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <AuthProvider>
        <p>App content</p>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe('AuthProvider', () => {
  it('restores the session on boot', async () => {
    server.use(http.post(apiUrl('/auth/refresh'), () => HttpResponse.json(testSession)));
    renderProvider();

    expect(screen.getByText('App content')).toBeInTheDocument();
    await screen.findByText('App content');
    await expect.poll(() => useAuthStore.getState().status).toBe('authenticated');
  });

  it("explains when it can't reach the server and retries on request", async () => {
    let attempts = 0;
    server.use(
      http.post(apiUrl('/auth/refresh'), () => {
        attempts += 1;
        return attempts === 1 ? HttpResponse.error() : HttpResponse.json(testSession);
      }),
    );
    renderProvider();

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText("We can't reach OrngPages right now")).toBeInTheDocument();

    await userEvent.setup().click(retry);

    expect(await screen.findByText('App content')).toBeInTheDocument();
    expect(useAuthStore.getState().status).toBe('authenticated');
  });
});
