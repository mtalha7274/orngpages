import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiUrl } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';

async function fillSignup(password = 'pool-season-2026') {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'Owner@Example.com ');
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  return user;
}

// OPEN-SOURCE-PLAN OS1.1.
const singleOwner = (signupOpen: boolean) =>
  server.use(
    http.get(apiUrl('/platform/status'), () =>
      HttpResponse.json({ builderChat: true, mcp: false, singleOwner: true, signupOpen }),
    ),
  );

describe('Sign up', () => {
  it('creates the account with the held prompt and asks to confirm the email', async () => {
    let body: unknown;
    server.use(
      http.post(apiUrl('/auth/signup'), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ email: 'owner@example.com' }, { status: 201 });
      }),
    );
    sessionStorage.setItem('landing-prompt', 'A pool cleaner');
    const app = renderApp('/signup');

    await fillSignup();

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
    expect(app.url()).toBe('/check-email?email=owner%40example.com');
    expect(body).toEqual({
      email: 'owner@example.com',
      password: 'pool-season-2026',
      prompt: 'A pool cleaner',
    });
    expect(useAuthStore.getState().accessToken).toBeNull();
    sessionStorage.clear();
  });

  it('validates the password length before calling the API', async () => {
    renderApp('/signup');

    await fillSignup('short');

    expect(await screen.findByRole('alert')).toHaveTextContent('Use at least 10 characters');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
  });

  it('sets up a single-owner install: the first account is the owner, without our terms', async () => {
    singleOwner(true);
    renderApp('/signup');

    expect(
      await screen.findByRole('heading', { name: 'Set up your OrngPages' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/This first account is the owner and the admin/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Terms of Service' })).not.toBeInTheDocument();
  });

  it('says sign-up is closed once a single-owner install has its owner', async () => {
    singleOwner(false);
    renderApp('/signup');

    expect(await screen.findByRole('heading', { name: 'Sign-up is closed' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });
});
