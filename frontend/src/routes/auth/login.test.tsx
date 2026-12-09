import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiUrl } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';

async function submitLogin() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'owner@example.com');
  await user.type(screen.getByLabelText('Password'), 'pool-season-2026');
  await user.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('Log in', () => {
  it('signs in and returns to the page in ?next=', async () => {
    const app = renderApp('/login?next=%2Faccount');

    await submitLogin();

    expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument();
    expect(app.url()).toBe('/account');
  });

  it('explains invalid credentials without saying which field was wrong', async () => {
    server.use(
      http.post(apiUrl('/auth/login'), () =>
        HttpResponse.json(
          { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid' } },
          { status: 401 },
        ),
      ),
    );
    renderApp('/login');

    await submitLogin();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That email and password don't match.",
    );
  });

  it('shows the rate-limit countdown and blocks retries until it ends', async () => {
    server.use(
      http.post(apiUrl('/auth/login'), () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', message: 'Slow down' } },
          { status: 429, headers: { 'Retry-After': '12' } },
        ),
      ),
    );
    renderApp('/login');

    await submitLogin();

    expect(await screen.findByText('Too many attempts. Try again in 12s.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
  });

  it('links to password reset', async () => {
    renderApp('/login');
    expect(await screen.findByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });
});
