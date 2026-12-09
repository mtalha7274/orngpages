import type { AuthSession } from '@repo/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { markMcpSetupSeen } from '@/features/mcp/setup-seen';
import { holdPromptForSignup } from '@/features/onboarding/start-from-prompt';
import { server } from '@/test/msw/server';
import { testSession } from '@/test/fixtures';
import { getMockDb } from '@/test/msw/db';
import { renderApp } from '@/test/render-app';

const timeout = { timeout: 10_000 };

function signIn(features: AuthSession['user']['features'], builderChat = true) {
  const session: AuthSession = {
    ...testSession,
    user: { ...testSession.user, features, ...(builderChat ? {} : { builderChat: false }) },
  };
  getMockDb().session = session;
  useAuthStore.getState().setSession(session);
}

describe('after sign-up: connect your AI, or skip (you, 2026-12-07)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('a new account that can connect its AI sees the setup page first, and can skip', async () => {
    signIn(['mcp']);
    const app = renderApp('/onboarding');
    expect(await screen.findByRole('heading', { name: /Welcome to/ }, timeout)).toBeInTheDocument();
    expect(app.url()).toBe('/onboarding/connect');
    expect(screen.getByRole('button', { name: /Claude/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Skip for now' }));
    await waitFor(() => expect(app.url()).toBe('/projects'), timeout);
  });

  it('once seen, it goes straight to a new project', async () => {
    signIn(['mcp']);
    markMcpSetupSeen(testSession.user.id);
    const app = renderApp('/onboarding');
    await waitFor(() => expect(app.url()).toBe('/onboarding/new'), timeout);
  });

  it('without your own AI, as before', async () => {
    signIn([]);
    const app = renderApp('/onboarding');
    await waitFor(() => expect(app.url()).toBe('/onboarding/new'), timeout);
  });

  it('a description typed before signing up waits for the AI: shown, saved to the account, and buildable by chat', async () => {
    signIn(['mcp']);
    holdPromptForSignup('Family-run Italian restaurant in Leeds');
    const saved: unknown[] = [];
    server.use(
      http.put('*/api/v1/mcp-connections/request', async ({ request }) => {
        saved.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/onboarding/connect');
    expect(
      await screen.findByText('Family-run Italian restaurant in Leeds', undefined, timeout),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(saved).toEqual([{ text: 'Family-run Italian restaurant in Leeds' }]),
    );
    // One way out: with the chat on, building it by chatting (not Skip).
    expect(
      screen.getByRole('button', { name: 'Build it by chatting instead' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Skip for now' })).toBeNull();
  });
});
