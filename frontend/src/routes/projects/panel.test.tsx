import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ASSISTANT_PRODUCT_NAME, type GitHubProjectDto } from '@repo/shared';
import type { CapabilityId } from '@repo/shared/app';
import type { ProjectChatbot } from '@repo/shared/assistant';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { registerChat, getRegisteredChat } from '@/features/agent/chat-registry';
import { useAuthStore } from '@/features/auth/auth-store';
import { emitServerEvent } from '@/lib/events/event-bus';
import { buildProject, seedPage, testSession } from '@/test/fixtures';
import { getMockDb } from '@/test/msw/db';
import { NO_BACKEND } from '@/test/msw/handlers/backend';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';
import { setViewportWidth } from '@/test/viewport';

const GITHUB: GitHubProjectDto = {
  available: true,
  allowed: true,
  connected: false,
  githubLogin: null,
  installations: [],
  pendingApprovals: [],
  link: null,
};
const CHATBOT: ProjectChatbot = {
  available: true,
  connected: false,
  botId: null,
  botName: null,
  showPopup: true,
  botStatus: null,
  status: null,
  lastSyncAt: null,
  lastError: null,
  openUrl: 'https://bot.example.com/bots',
  scopes: [],
  bots: [],
  canMakeBots: false,
  needsPlan: false,
  plansUrl: 'https://bot.example.com/plans',
  learning: false,
};

function setup(width = 1280, path = '/projects/project-1', capabilities: CapabilityId[] = []) {
  setViewportWidth(width);
  useAuthStore.getState().setSession(testSession);
  const project = buildProject({
    status: 'PUBLISHED',
    liveUrl: 'https://crystal-clear-pools.example.com',
    liveContentVersion: 3,
    capabilities,
  });
  getMockDb().projects.push(project);
  seedPage(project);
  return renderApp(path);
}

describe('project panel', () => {
  it.each([1280, 820, 390])('opens Settings from the project toggle at %i px', async (width) => {
    const app = setup(width);
    // The first test loads the builder's lazy route cold; under a full parallel run that takes over a second.
    await screen.findByPlaceholderText('Describe a change…', {}, { timeout: 5000 });
    const toggle =
      width < 768
        ? await screen.findByRole('tab', { name: 'More: domain, settings and Cloud' })
        : await screen.findByRole('link', { name: 'More: domain, settings and Cloud' });
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe('/projects/project-1/settings'),
    );
    const panel = await screen.findByRole('navigation', { name: 'Project' }, { timeout: 5000 });
    expect(app.router.state.location.pathname).toBe('/projects/project-1/settings');
    expect(
      within(panel)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Settings', 'Integrations']);
    // CAPABILITIES-PLAN CB4/CB18: Leads, Database and the rest appear once they're turned on.
    expect(within(panel).getByRole('button', { name: /Add capability/ })).toBeInTheDocument();
  });

  it('keeps Integrations right under Settings, with each one on a page of its own (EB6.17)', async () => {
    server.use(
      http.get('*/api/v1/projects/:projectId/backend', () =>
        HttpResponse.json({ ...NO_BACKEND, available: true, canManage: true }),
      ),
      http.get('*/api/v1/projects/:projectId/github', () => HttpResponse.json(GITHUB)),
      http.get('*/api/v1/projects/:projectId/chatbot', () => HttpResponse.json(CHATBOT)),
    );
    // A project whose chatbot was connected before still has no Chatbot tab.
    const app = setup(1280, '/projects/project-1/settings', ['leads', 'chatbot']);
    const panel = await screen.findByRole('navigation', { name: 'Project' }, { timeout: 5000 });
    expect(
      within(panel)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Settings', 'Integrations', 'Leads']);
    await waitFor(() => expect(app.router.state.location.search).toContain('chat='));
    fireEvent.click(within(panel).getByRole('link', { name: 'Integrations' }));
    await screen.findByRole('link', { name: 'Supabase, not connected' }, { timeout: 5000 });
    expect(
      screen.getByRole('link', { name: `${ASSISTANT_PRODUCT_NAME}, not connected` }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'GitHub, not connected' }));
    await screen.findByRole('button', { name: 'Connect GitHub' }, { timeout: 5000 });
    expect(app.router.state.location.pathname).toBe('/projects/project-1/integrations/github');
    // The way back to the list, above the page.
    fireEvent.click(screen.getAllByRole('link', { name: 'Integrations' }).at(-1)!);
    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe('/projects/project-1/integrations'),
    );
  });

  it.each([
    ['backend', '/projects/project-1/integrations/supabase'],
    ['chatbot', '/projects/project-1/integrations/chatbot'],
  ])('sends the old %s link to its integration', async (path, page) => {
    server.use(
      http.get('*/api/v1/projects/:projectId/github', () => HttpResponse.json(GITHUB)),
      http.get('*/api/v1/projects/:projectId/chatbot', () => HttpResponse.json(CHATBOT)),
    );
    const app = setup(1280, `/projects/project-1/${path}`);
    await waitFor(() => expect(app.router.state.location.pathname).toBe(page), { timeout: 5000 });
  });

  it('turns a capability on from ⌘K and lists it in the panel', async () => {
    setup(1280, '/projects/project-1/settings');
    const panel = await screen.findByRole('navigation', { name: 'Project' }, { timeout: 5000 });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const search = await screen.findByRole('textbox', { name: 'Search capabilities' });
    fireEvent.change(search, { target: { value: 'login' } });
    const list = screen.getByRole('list', { name: 'Capabilities' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((option) => option.textContent),
    ).toEqual([expect.stringContaining('Users')]);
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() =>
      expect(getMockDb().projects[0]?.capabilities).toEqual(['database', 'users']),
    );
    await waitFor(() =>
      expect(
        within(panel)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['Settings', 'Integrations', 'Database', 'Users']),
    );
  });

  it('opens a lead from the Leads tab and changes its status', async () => {
    setup(1280, '/projects/project-1/contacts/contact-1', ['leads']);
    // The lead's name is the drawer's title once it has loaded.
    await screen.findByRole('heading', { name: 'Jordan Blake' }, { timeout: 5000 });
    const drawer = screen.getByRole('dialog', { name: 'Jordan Blake' });
    expect(
      await within(drawer).findByText('Do you have time for a pool cleaning next week?'),
    ).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Booked' }));
    await waitFor(() =>
      expect(within(drawer).getByRole('button', { name: 'Booked' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
  });

  it.each(['home', 'history', 'versions'])('old %s links open the builder', async (path) => {
    const app = setup(1280, `/projects/project-1/${path}`);
    await screen.findByRole('heading', { name: 'Builder' });
    expect(app.url()).toBe('/projects/project-1');
  });

  it('redirects old domain links into Settings', async () => {
    const app = setup(1280, '/projects/project-1/domain');
    await screen.findByRole('heading', { name: 'Settings' });
    expect(app.router.state.location.pathname).toBe('/projects/project-1/settings');
    expect(app.router.state.location.hash).toBe('#domains');
  });

  it('sends old order and Store links to the project: the store is gone (STORE-REMOVAL-PLAN SX2)', async () => {
    const app = setup(1280, '/projects/project-1/orders?order=order-1');
    await waitFor(() => expect(app.url()).toBe('/projects/project-1'), { timeout: 5000 });
  });

  it('leaves the builder and clears project data after ownership transfers', async () => {
    const app = setup(1280, '/projects/project-1/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    await screen.findByPlaceholderText('Describe a change…');
    registerChat(
      'project-1',
      'private-session',
      [
        {
          id: 'private-message',
          role: 'assistant',
          parts: [{ type: 'text', text: 'Private project history' }],
        },
      ],
      app.queryClient,
    );
    getMockDb().projects = [];
    emitServerEvent({
      type: 'project.ownership.changed',
      projectId: 'project-1',
      previousOwnerId: 'user-1',
      ownerId: 'user-2',
    });
    await waitFor(() => expect(app.router.state.location.pathname).toBe('/projects'));
    await waitFor(() =>
      expect(app.queryClient.getQueryData(['projects', 'project-1'])).toBeUndefined(),
    );
    await waitFor(() => expect(getRegisteredChat('private-session')).toBeUndefined());
  });

  it('can take a live project offline from Settings', async () => {
    setup(1280, '/projects/project-1/settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Take offline' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take your project offline?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take offline' }));
    await waitFor(() => expect(getMockDb().projects[0]?.status).toBe('UNPUBLISHED'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Take offline' })).not.toBeInTheDocument(),
    );
  });

  it('refreshes the bell when a form-message notification arrives', async () => {
    setup();
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    getMockDb().notifications.unshift({
      id: 'notification-message',
      type: 'lead',
      title: 'New message',
      body: 'Ana: Please send a quote.',
      link: '/projects/project-1',
      read: false,
      createdAt: new Date().toISOString(),
    });
    emitServerEvent({ type: 'notification.created', notificationId: 'notification-message' });
    fireEvent.click(bell);
    expect(await screen.findByText('Ana: Please send a quote.')).toBeInTheDocument();
  });
});
