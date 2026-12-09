import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';

describe('Forgot password', () => {
  it('always confirms without revealing whether the account exists', async () => {
    renderApp('/forgot-password');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'someone@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText(/If an account exists for/)).toHaveTextContent('someone@example.com');
  });
});

describe('Reset password', () => {
  it('requires both passwords to match', async () => {
    renderApp('/reset-password?token=abc');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('New password'), 'new-password-123');
    await user.type(screen.getByLabelText('Confirm new password'), 'different-password');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByText("Passwords don't match")).toBeInTheDocument();
  });

  it('offers a new link when the token has expired', async () => {
    server.use(
      http.post(apiUrl('/auth/reset-password'), () =>
        HttpResponse.json(
          { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } },
          { status: 400 },
        ),
      ),
    );
    renderApp('/reset-password?token=old');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('New password'), 'new-password-123');
    await user.type(screen.getByLabelText('Confirm new password'), 'new-password-123');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(
      await screen.findByRole('heading', { name: 'This link has expired' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Send a new link' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('confirms the update', async () => {
    renderApp('/reset-password?token=good');
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('New password'), 'new-password-123');
    await user.type(screen.getByLabelText('Confirm new password'), 'new-password-123');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByRole('heading', { name: 'Password updated' })).toBeInTheDocument();
  });

  it('treats a missing token as an expired link', async () => {
    renderApp('/reset-password');
    expect(
      await screen.findByRole('heading', { name: 'This link has expired' }),
    ).toBeInTheDocument();
  });
});

describe('Verify email', () => {
  it('verifies once, signs in, and starts building the prompt saved at signup', async () => {
    let calls = 0;
    server.use(
      http.get(apiUrl('/projects'), () => HttpResponse.json({ items: [] })),
      http.post(apiUrl('/auth/verify-email'), () => {
        calls += 1;
        return HttpResponse.json({
          ...testSession,
          user: { ...testSession.user, emailVerifiedAt: '2026-09-29T00:00:00.000Z' },
          pendingPrompt: 'A pool cleaner in Austin',
        });
      }),
    );
    const app = renderApp('/verify-email?token=abc');

    await expect.poll(() => app.url()).toMatch(/^\/projects\/project-[0-9a-f]{8}\/start/);
    expect(useAuthStore.getState().user?.emailVerifiedAt).not.toBeNull();
    expect(calls).toBe(1);
  });

  it('asks owners to log in when the token expired', async () => {
    server.use(
      http.post(apiUrl('/auth/verify-email'), () =>
        HttpResponse.json(
          { error: { code: 'TOKEN_INVALID', message: 'Invalid' } },
          { status: 400 },
        ),
      ),
    );
    renderApp('/verify-email?token=used');

    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });
});
