import type { AuthSession } from '@repo/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { NEW_PROJECT_PROMPT } from '@/features/mcp/prompts';
import { holdPromptForSignup } from '@/features/onboarding/start-from-prompt';
import { queryKeys } from '@/lib/api/query-keys';
import { deferred } from '@/test/deferred';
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

const CLAUDE = {
  id: '01a269b4-0000-7000-8000-000000000001',
  appName: 'Claude',
  redirectHost: 'claude.ai',
  scopes: [{ id: 'projects:write', label: 'Edit your projects' }],
  allProjects: true,
  projects: [],
  createdAt: '2026-12-23T10:00:00.000Z',
  lastUsedAt: null,
};
const ACME = {
  id: '01a269b4-0000-7000-8000-000000000002',
  organizationName: 'Acme',
  organizationSlug: 'acme',
  status: 'ok',
};

const withAi = () =>
  server.use(
    http.get('*/api/v1/mcp-connections', () => HttpResponse.json({ connections: [CLAUDE] })),
  );
const withSupabase = (connections: (typeof ACME)[] = []) =>
  server.use(
    http.get('*/api/v1/integrations/supabase', () =>
      HttpResponse.json({ available: true, connections }),
    ),
  );
const step = (name: RegExp) => screen.getByRole('button', { name });
const progress = async () => {
  const nav = await screen.findByRole('navigation', { name: 'Setup progress' }, timeout);
  return within(nav)
    .getAllByRole('listitem')
    .map((item) => item.textContent);
};

describe('after sign-up: connect your AI and Supabase, or skip (you, 2026-12-07 and 2026-12-23)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('a new account sees one thing to do per step, and can skip both', async () => {
    signIn(['mcp', 'supabase'], false);
    withSupabase();
    const app = renderApp('/onboarding');
    await screen.findByRole('heading', { name: 'Connect your AI' }, timeout);
    expect(app.url()).toBe('/onboarding/connect');
    expect(screen.getByText('It builds your site. You just ask.')).toBeVisible();
    expect(await progress()).toEqual(['1Your AI', '2Supabase', '3Start building']);

    // There's no project to pick yet.
    fireEvent.click(screen.getByRole('button', { name: /^Claude$/ }));
    expect(await screen.findByText(/sign in and pick all projects/)).toBeInTheDocument();
    // One step at a time: Next opens the one after it, and a done one opens again.
    expect(step(/^Open Connectors/)).toHaveAttribute('aria-expanded', 'true');
    expect(step(/^Sign in/)).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getAllByRole('button', { name: 'Next' })[0]!);
    expect(step(/^Open Connectors, done/)).toHaveAttribute('aria-expanded', 'false');
    expect(step(/^Add orngpages-dev/)).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(step(/^Open Connectors, done/));
    expect(step(/^Open Connectors$/)).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('link', { name: 'Skip for now' }));
    await screen.findByRole('heading', { name: 'Connect Supabase' }, timeout);
    expect(app.url()).toBe('/onboarding/supabase');
    expect(await screen.findByRole('button', { name: 'Connect Supabase' })).toBeEnabled();
    expect(await progress()).toEqual(['1Your AIskipped', '2Supabase', '3Start building']);

    fireEvent.click(screen.getByRole('link', { name: 'Do it later' }));
    await waitFor(() => expect(app.url()).toBe('/projects'), timeout);
  });

  it('shows what connected, then the words that start the build', async () => {
    signIn(['mcp', 'supabase'], false);
    withAi();
    withSupabase([ACME]);
    const app = renderApp('/onboarding/connect');
    await screen.findByRole('heading', { name: 'Claude is connected' }, timeout);
    expect(screen.queryByRole('link', { name: 'Skip for now' })).toBeNull();
    expect(screen.queryByText(NEW_PROJECT_PROMPT)).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Continue' }));

    await screen.findByRole('heading', { name: 'Supabase is connected' }, timeout);
    expect(screen.queryByRole('link', { name: 'Do it later' })).toBeNull();
    expect(await progress()).toEqual(['Your AIdone', 'Supabasedone', '3Start building']);
    fireEvent.click(screen.getByRole('link', { name: 'Continue' }));

    expect(await screen.findByText(NEW_PROJECT_PROMPT, undefined, timeout)).toBeVisible();
    expect(app.url()).toBe('/onboarding/start');
    expect(screen.getByText('Waiting for your project…')).toBeVisible();
    expect(screen.getByRole('link', { name: /Open Claude/ })).toHaveAttribute(
      'href',
      'https://claude.ai/new',
    );
  });

  it('leaves Supabase out for an account that can’t use it', async () => {
    signIn(['mcp'], false);
    withAi();
    const app = renderApp('/onboarding/connect');
    expect(await progress()).toHaveLength(2);
    fireEvent.click(await screen.findByRole('link', { name: 'Continue' }, timeout));
    await waitFor(() => expect(app.url()).toBe('/onboarding/start'), timeout);
  });

  it('goes to Supabase to approve, and comes back to the same step, which finishes it (EB6.15)', async () => {
    signIn(['mcp', 'supabase'], false);
    withSupabase();
    const assign = vi.fn<(url: string) => void>();
    const { href, origin, hostname, pathname, search } = window.location;
    vi.stubGlobal('location', { href, origin, hostname, pathname, search, assign });
    server.use(
      http.post('*/api/v1/integrations/supabase/connect', () =>
        HttpResponse.json({ url: 'https://api.supabase.com/v1/oauth/authorize?state=s' }),
      ),
    );
    renderApp('/onboarding/supabase');
    fireEvent.click(await screen.findByRole('button', { name: 'Connect Supabase' }, timeout));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://api.supabase.com/v1/oauth/authorize?state=s'),
    );
    vi.unstubAllGlobals();
    cleanup();

    // Approved there.
    const answered = deferred();
    const sent: unknown[] = [];
    server.use(
      http.post('*/api/v1/integrations/supabase/callback', async ({ request }) => {
        sent.push(await request.json());
        await answered.promise;
        withSupabase([ACME]);
        return HttpResponse.json({
          projectId: null,
          returnTo: 'onboarding',
          outcome: 'connected',
        });
      }),
    );
    const state = 's'.repeat(32);
    const app = renderApp(`/connect/supabase/callback?code=abc&state=${state}`);
    expect(
      await screen.findByRole('button', { name: 'Connecting Supabase' }, timeout),
    ).toBeDisabled();
    // The code is gone from the address.
    expect(app.url()).toBe('/onboarding/supabase');
    expect(screen.getByRole('heading', { name: 'Connect Supabase' })).toBeInTheDocument();
    answered.resolve();
    expect(
      await screen.findByRole('heading', { name: 'Supabase is connected' }, timeout),
    ).toBeInTheDocument();
    expect(sent).toEqual([{ state, code: 'abc' }]);
  });

  it('says so when the owner said no on Supabase', async () => {
    signIn(['mcp', 'supabase'], false);
    withSupabase();
    sessionStorage.setItem('supabase-connect-from', '/onboarding/supabase');
    server.use(
      http.post('*/api/v1/integrations/supabase/callback', () =>
        HttpResponse.json({ projectId: null, returnTo: 'onboarding', outcome: 'cancelled' }),
      ),
    );
    renderApp(`/connect/supabase/callback?error=access_denied&state=${'s'.repeat(32)}`);
    expect(await screen.findByText(/wasn’t approved/, undefined, timeout)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Connect Supabase' })).toBeEnabled();
  });

  it('from a project: the same steps for one more app, waiting for a new one, and back (you, 2026-12-23)', async () => {
    signIn(['mcp', 'supabase'], false);
    withSupabase();
    let connections = [CLAUDE];
    const connecting: unknown[] = [];
    server.use(
      http.get('*/api/v1/mcp-connections', () => HttpResponse.json({ connections })),
      http.post('*/api/v1/mcp-connections/connecting', async ({ request }) => {
        connecting.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const app = renderApp('/onboarding/connect?project=project-1');
    // Claude is connected already: that's no reason to say it's done.
    await screen.findByRole('heading', { name: 'Connect your AI' }, timeout);
    expect(screen.queryByRole('navigation', { name: 'Setup progress' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute(
      'href',
      '/projects/project-1',
    );
    await waitFor(() => expect(connecting).toEqual([{ projectId: 'project-1' }]));
    fireEvent.click(screen.getByRole('button', { name: /^ChatGPT$/ }));
    expect(
      await screen.findByRole('heading', { name: 'Connect ChatGPT' }, timeout),
    ).toBeInTheDocument();
    expect(screen.queryByText(/all projects/)).toBeNull();

    connections = [CLAUDE, { ...CLAUDE, id: 'new', appName: 'ChatGPT' }];
    await app.queryClient.invalidateQueries({ queryKey: queryKeys.mcpConnections() });
    await screen.findByRole('heading', { name: 'ChatGPT is connected' }, timeout);
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      '/projects/project-1',
    );
  });

  it('a second tab that follows the sign-up gets the steps too, and makes no project', async () => {
    signIn(['mcp'], false);
    let made = 0;
    server.use(
      http.post('*/api/v1/projects', () => {
        made += 1;
        return new HttpResponse(null, { status: 500 });
      }),
    );
    const first = renderApp('/onboarding');
    await waitFor(() => expect(first.url()).toBe('/onboarding/connect'), timeout);
    await screen.findByRole('heading', { name: 'Connect your AI' }, timeout);
    cleanup();
    const second = renderApp('/onboarding');
    await screen.findByRole('heading', { name: 'Connect your AI' }, timeout);
    expect(second.url()).toBe('/onboarding/connect');
    expect(made).toBe(0);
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
    fireEvent.click(screen.getByRole('link', { name: 'Skip for now' }));
    expect(
      await screen.findByRole('button', { name: 'Build it by chatting' }, timeout),
    ).toBeEnabled();
  });
});
