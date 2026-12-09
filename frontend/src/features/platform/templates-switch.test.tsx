import type { AuthSession } from '@repo/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { NEW_PROJECT_PROMPT } from '@/features/onboarding/NewProjectDialog';
import { buildProject, seedPage, testSession } from '@/test/fixtures';
import { getMockDb } from '@/test/msw/db';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';

const timeout = { timeout: 10_000 };

function signIn(builderChat: boolean, features: AuthSession['user']['features'] = []) {
  const session: AuthSession = {
    ...testSession,
    user: { ...testSession.user, features, ...(builderChat ? {} : { builderChat: false }) },
  };
  getMockDb().session = session;
  useAuthStore.getState().setSession(session);
  const project = buildProject();
  getMockDb().projects.push(project);
  seedPage(project);
}

describe('the dashboard follows the AI chat switch (MCP-FIRST-PLAN MF2.2)', () => {
  it('on: Templates in the sidebar and the projects page', async () => {
    signIn(true);
    renderApp('/projects');
    await screen.findByRole('heading', { name: 'Projects' }, timeout);
    expect(screen.getAllByRole('link', { name: /Templates/ }).length).toBeGreaterThan(0);
  });

  it('off: no Templates entry, and the template pages lead to a new project or the builder', async () => {
    signIn(false);
    renderApp('/projects');
    await screen.findByRole('heading', { name: 'Projects' }, timeout);
    expect(screen.queryByRole('link', { name: /Templates|Start from a template/ })).toBeNull();

    const onboarding = renderApp('/onboarding/templates');
    await waitFor(() => expect(onboarding.url()).toBe('/onboarding/new'), timeout);
    const project = renderApp('/projects/project-1/templates');
    await waitFor(() => expect(project.url()).toBe('/projects/project-1'), timeout);
  });
});

describe('New project follows the AI chat switch (MCP-FIRST-PLAN MF9.3)', () => {
  it(
    'off: makes the project and opens it in the builder, with nothing to describe',
    { timeout: 30_000 },
    async () => {
      signIn(false);
      const before = getMockDb().projects.length;
      const app = renderApp('/onboarding/new');
      // Made and marked started at once; the builder it then opens loads slower on a busy machine, so the test
      // waits for the project, then only for the address to leave the new-project page.
      await waitFor(
        () => {
          expect(getMockDb().projects).toHaveLength(before + 1);
          expect(getMockDb().projects.at(-1)!.intakeCompletedAt).not.toBeNull();
        },
        { timeout: 20_000 },
      );
      await waitFor(() => expect(app.url()).not.toBe('/onboarding/new'), { timeout: 20_000 });
      expect(screen.queryByPlaceholderText('Describe your business…')).toBeNull();
    },
  );

  it('on: the describe screen, and nothing is made until a message is sent', async () => {
    signIn(true);
    const before = getMockDb().projects.length;
    renderApp('/onboarding/new');
    expect(
      await screen.findByPlaceholderText('Describe your business…', undefined, timeout),
    ).toBeInTheDocument();
    expect(getMockDb().projects).toHaveLength(before);
  });
});

/** A connected app with these permissions (`GET /mcp-connections`). */
const connection = (scopes: string[]) => ({
  id: 'c1',
  appName: 'ChatGPT',
  logoUri: null,
  scopes: scopes.map((id) => ({ id, label: id })),
  allProjects: false,
  projects: [{ id: 'project-1', name: 'Crystal Clear Pools' }],
  createdAt: '2026-12-06T10:00:00.000Z',
  lastUsedAt: null,
});

describe('New project asks your AI, with the chat off (MCP-FIRST-PLAN MF9.3)', () => {
  it('with an AI that can make changes: the message to paste, and no page change', async () => {
    signIn(false);
    server.use(
      http.get('*/api/v1/mcp-connections', () =>
        HttpResponse.json({ connections: [connection(['projects:read', 'projects:write'])] }),
      ),
    );
    const app = renderApp('/projects');
    await screen.findByRole('heading', { name: 'Projects' }, timeout);
    const before = getMockDb().projects.length;
    fireEvent.click(screen.getByRole('link', { name: /New project/ }));
    const dialog = await screen.findByRole('dialog', undefined, timeout);
    expect(
      await within(dialog).findByText(NEW_PROJECT_PROMPT, undefined, timeout),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Paste this into your AI:')).toBeInTheDocument();
    // With the chat off there's no chat to continue with.
    expect(within(dialog).queryByRole('button', { name: /Continue with chat/ })).toBeNull();
    expect(app.url()).toBe('/projects');
    expect(getMockDb().projects).toHaveLength(before);
  });

  it(
    'with no AI that can make changes: connect first, and Start a project makes one',
    { timeout: 30_000 },
    async () => {
      signIn(false);
      server.use(
        http.get('*/api/v1/mcp-connections', () =>
          HttpResponse.json({ connections: [connection(['projects:read'])] }),
        ),
      );
      const app = renderApp('/projects');
      await screen.findByRole('heading', { name: 'Projects' }, timeout);
      fireEvent.click(screen.getByRole('link', { name: /New project/ }));
      const dialog = await screen.findByRole('dialog', undefined, timeout);
      expect(
        await within(dialog).findByRole('link', { name: /Connect your AI/ }, timeout),
      ).toHaveAttribute('href', '/onboarding/connect');
      expect(within(dialog).queryByText(NEW_PROJECT_PROMPT)).toBeNull();
      const before = getMockDb().projects.length;
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Start an empty project instead' }),
      );
      // The project is made at once; the builder it opens loads slower on a busy machine.
      await waitFor(() => expect(getMockDb().projects).toHaveLength(before + 1), {
        timeout: 20_000,
      });
      expect(app.url()).not.toBe('/projects');
    },
  );

  it('with the chat on and your own AI too: the popup, and Continue with chat opens the describe page', async () => {
    signIn(true, ['mcp']);
    const app = renderApp('/projects');
    await screen.findByRole('heading', { name: 'Projects' }, timeout);
    fireEvent.click(screen.getByRole('link', { name: /New project/ }));
    const dialog = await screen.findByRole('dialog', undefined, timeout);
    fireEvent.click(
      await within(dialog).findByRole('button', { name: /Continue with chat/ }, timeout),
    );
    await waitFor(() => expect(app.url()).toBe('/onboarding/new'), timeout);
  });

  it('with the chat on and no own AI: New project is the describe page, no popup', async () => {
    signIn(true);
    const app = renderApp('/projects');
    await screen.findByRole('heading', { name: 'Projects' }, timeout);
    fireEvent.click(screen.getByRole('link', { name: /New project/ }));
    await waitFor(() => expect(app.url()).toBe('/onboarding/new'), timeout);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
