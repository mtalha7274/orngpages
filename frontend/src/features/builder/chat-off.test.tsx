import type { AuthSession } from '@repo/shared';
import type { AppOverview } from '@repo/shared/app';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { appKeys } from '@/features/app/api';
import { useAuthStore } from '@/features/auth/auth-store';
import { queryKeys } from '@/lib/api/query-keys';
import { Component as DatabasePage } from '@/routes/projects/database';
import { buildProject, seedPage, testSession } from '@/test/fixtures';
import { getMockDb } from '@/test/msw/db';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { setViewportWidth } from '@/test/viewport';

const PENDING_KEY = 'pending-prompt:project-1';

/** Signs in an owner with the builder's AI chat on or off (MCP-FIRST-PLAN MF1), and features such as `mcp`. */
function signIn(builderChat: boolean, features: AuthSession['user']['features'] = []) {
  const session: AuthSession = {
    ...testSession,
    user: { ...testSession.user, features, ...(builderChat ? {} : { builderChat: false }) },
  };
  getMockDb().session = session;
  useAuthStore.getState().setSession(session);
}

function seedProject(overrides: Parameters<typeof buildProject>[0] = {}) {
  const project = buildProject(overrides);
  getMockDb().projects.push(project);
  seedPage(project);
  return project;
}

/** A chat that had messages after it was made: one the owner may want to read again. */
function seedActiveChat(projectId: string) {
  getMockDb().chatSessions[projectId] = [
    {
      id: `chat-${projectId}`,
      projectId,
      title: 'Pool page',
      status: 'ACTIVE',
      createdAt: '2026-11-01T10:00:00.000Z',
      lastActivityAt: '2026-11-01T10:20:00.000Z',
      hasRunning: false,
      hasQueued: false,
    },
  ];
}

const timeout = { timeout: 10_000 };

// The message field keeps its words per project: not from one test to the next.
afterEach(() => localStorage.clear());

/** One step of the owner's AI in its log. */
const activity = (tool: string, versionId?: string) => ({
  id: `a-${tool}`,
  author: 'APP',
  kind: 'ACTIVITY',
  clientName: 'Codex',
  text: '',
  data: {
    steps: [
      { tool, label: tool, at: new Date().toISOString(), ...(versionId ? { versionId } : {}) },
    ],
  },
  readAt: null,
  readBy: null,
  createdAt: new Date().toISOString(),
});

describe('the builder with the AI chat off (MCP-FIRST-PLAN MF1)', () => {
  it('shows the chat, with its composer and Start fresh, while the chat is on', async () => {
    signIn(true);
    seedProject();
    renderApp('/projects/project-1');
    await screen.findByPlaceholderText('Describe a change…', undefined, timeout);
    expect(screen.getByRole('button', { name: 'Start a fresh chat' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Connect your AI' })).not.toBeInTheDocument();
  });

  it('shows connecting your own AI instead, with no message field and no Start fresh', async () => {
    signIn(false, ['mcp']);
    seedProject();
    renderApp('/projects/project-1');
    await screen.findByRole('heading', { name: 'Connect your AI' }, timeout);
    expect(screen.getByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '/onboarding/connect?project=project-1',
    );
    expect(screen.queryByPlaceholderText('Describe a change…')).not.toBeInTheDocument();
    // YOUR-AI-PLAN YA3.3: nothing would read a message yet, so there is no field (you, 2026-12-28).
    expect(screen.queryByRole('textbox', { name: 'Message to your AI' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a fresh chat' })).not.toBeInTheDocument();
    // A fresh chat that never had a message isn't worth showing.
    expect(screen.queryByRole('button', { name: 'Show earlier AI chats' })).not.toBeInTheDocument();
  });

  it('shows the message field once an AI is connected, with what was asked before (YA3.3)', async () => {
    signIn(false, ['mcp']);
    seedProject();
    let connections: unknown[] = [];
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({ entries: [], before: null, connections }),
      ),
    );
    const view = renderApp('/projects/project-1');
    await screen.findByRole('heading', { name: 'Connect your AI' }, timeout);
    act(() => useDraftPrefillStore.getState().prefill('Add a price list', 'project-1'));
    expect(screen.queryByRole('textbox', { name: 'Message to your AI' })).not.toBeInTheDocument();
    connections = [{ grantId: 'g1', clientName: 'Claude', lastUsedAt: null }];
    await view.queryClient.invalidateQueries();
    const field = await screen.findByRole('textbox', { name: 'Message to your AI' }, timeout);
    expect(field).toHaveAttribute('placeholder', 'Tell Claude what to change…');
    expect(field).toHaveValue('Add a price list');
  });

  it('says connecting your own AI is coming to accounts without the feature', async () => {
    signIn(false);
    seedProject();
    renderApp('/projects/project-1');
    await screen.findByText(/Connecting your own AI is coming/, undefined, timeout);
    expect(screen.queryByRole('heading', { name: 'Connect your AI' })).not.toBeInTheDocument();
  });

  it("shows earlier AI chats to read, without the chat's composer", async () => {
    signIn(false, ['mcp']);
    seedProject();
    seedActiveChat('project-1');
    renderApp('/projects/project-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Show earlier AI chats' }, timeout));
    expect(await screen.findByRole('heading', { name: 'Earlier AI chats' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Describe a change…')).not.toBeInTheDocument();
    // With no AI connected, nothing here sends.
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.getByRole('button', { name: 'Show earlier AI chats' })).toBeInTheDocument();
  });
});

describe('the start screen with the AI chat off (MCP-FIRST-PLAN MF1)', () => {
  it('opens the builder without sending the description, which stays for the owner’s own AI', async () => {
    signIn(false, ['mcp']);
    seedProject({ intakeCompletedAt: null });
    sessionStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ text: 'A pool cleaning business', attachments: [], textFiles: [] }),
    );
    let completed = 0;
    let sent = 0;
    server.use(
      http.post('*/api/v1/projects/:projectId/intake/complete', () => {
        completed += 1;
        getMockDb().projects[0]!.intakeCompletedAt = '2026-12-06T10:00:00.000Z';
        return HttpResponse.json({ ok: true });
      }),
      http.post('*/api/v1/projects/:projectId/sessions/:sessionId/messages', () => {
        sent += 1;
        return HttpResponse.json({}, { status: 409 });
      }),
    );
    // MF9.3: no click needed: it opens by itself, once.
    const app = renderApp('/projects/project-1/start');
    expect(screen.queryByPlaceholderText(/Describe/)).not.toBeInTheDocument();
    await waitFor(() => expect(app.url()).toBe('/projects/project-1'), timeout);
    expect(completed).toBe(1);
    expect(sent).toBe(0);
    expect(sessionStorage.getItem(PENDING_KEY)).toContain('A pool cleaning business');
    sessionStorage.removeItem(PENDING_KEY);
  });
});

/** An empty Database page, on a project that has it turned on. */
function renderEmptyPage(page: 'database') {
  const project = buildProject({ status: 'PUBLISHED', capabilities: ['database'] });
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  const overview: AppOverview = {
    hasApp: true,
    collections: [],
    currency: 'USD',
    accessReport: null,
    refreshFailedAt: null,
  };
  queryClient.setQueryData(appKeys.overview(project.id), overview);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/database" element={<DatabasePage />} />
    </Routes>,
    { route: `/projects/${project.id}/${page}`, queryClient },
  );
}

describe('asking the AI from other pages (MCP-FIRST-PLAN MF1)', () => {
  it.each([['database', 'No tables yet']] as const)(
    'the empty %s page offers "Ask the AI" only with the chat on',
    async (page, title) => {
      signIn(true);
      renderEmptyPage(page);
      await screen.findByText(title);
      expect(screen.getByRole('button', { name: 'Ask the AI' })).toBeInTheDocument();
    },
  );

  it.each([['database', 'No tables yet']] as const)(
    'the empty %s page has no "Ask the AI" with the chat off',
    async (page, title) => {
      signIn(false);
      renderEmptyPage(page);
      await screen.findByText(title);
      expect(screen.queryByRole('button', { name: 'Ask the AI' })).not.toBeInTheDocument();
    },
  );
});

/** The log's header: "MCPs", and the connected apps for screen readers. */
const changesHeader = (_: string, element: Element | null) =>
  element?.tagName === 'P' && (element.textContent ?? '').startsWith('MCPs: ');

describe('the Changes tab with the chat on (MCP-FIRST-PLAN MF4, MF11.9)', () => {
  const connected = {
    entries: [],
    before: null,
    connections: [{ grantId: 'g1', clientName: 'Claude', lastUsedAt: null }],
  };

  it('shows next to the chat once an app is connected', async () => {
    signIn(true, ['mcp']);
    seedProject();
    server.use(http.get('*/api/v1/projects/:projectId/log', () => HttpResponse.json(connected)));
    renderApp('/projects/project-1');
    // "Your AI" comes first and opens first (you, 2026-12-07); the chat is one click away.
    const tabs = await screen.findAllByRole('tab', undefined, timeout);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Your AI', 'AI chat']);
    await waitFor(() => expect(tabs[0]).toHaveAttribute('aria-selected', 'true'));
    // Until the AI's first change, the tab holds the connect card, as with the chat off.
    expect(await screen.findByRole('heading', { name: 'Connect your AI' })).toBeInTheDocument();
    // New chat sits under the tabs, in the AI chat tab, not in the top bar.
    expect(screen.queryByRole('button', { name: 'Start a fresh chat' })).not.toBeInTheDocument();
    fireEvent.click(tabs[1]!);
    expect(await screen.findByPlaceholderText('Describe a change…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start a fresh chat' })).toBeInTheDocument();
  });

  it('sends "Set up and publish" in the AI chat when "Your AI" is open, instead of typing it there', async () => {
    signIn(true, ['mcp']);
    seedProject();
    const sent: unknown[] = [];
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () => HttpResponse.json(connected)),
      http.post(
        '*/api/v1/projects/:projectId/sessions/:sessionId/messages',
        async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({ runId: 'r1', disposition: 'started', queuePosition: null });
        },
      ),
    );
    renderApp('/projects/project-1');
    await waitFor(
      () =>
        expect(screen.getByRole('tab', { name: 'Your AI' })).toHaveAttribute(
          'aria-selected',
          'true',
        ),
      timeout,
    );
    await screen.findByRole('textbox', { name: 'Message to your AI' }, timeout);
    act(() =>
      useDraftPrefillStore
        .getState()
        .sendNow('Set up accounts, then publish', 'project-1', 'make-real-publish'),
    );
    await waitFor(() => expect(sent).toHaveLength(1), timeout);
    expect(sent[0]).toMatchObject({
      message: { text: 'Set up accounts, then publish', optionId: 'make-real-publish' },
    });
    expect(screen.getByRole('tab', { name: 'AI chat' })).toHaveAttribute('aria-selected', 'true');
    // The owner's own AI has none of it, and the tab is theirs to change again.
    fireEvent.click(screen.getByRole('tab', { name: 'Your AI' }));
    expect(await screen.findByRole('textbox', { name: 'Message to your AI' })).toHaveValue('');
  });

  it('shows with no app connected yet, the chat open first and the connect card one tap away (2026-12-10)', async () => {
    signIn(true, ['mcp']);
    seedProject();
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({ entries: [], before: null, connections: [] }),
      ),
    );
    renderApp('/projects/project-1');
    await screen.findByPlaceholderText('Describe a change…', undefined, timeout);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Your AI', 'AI chat']);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(tabs[0]!);
    expect(await screen.findByRole('heading', { name: 'Connect your AI' })).toBeInTheDocument();
  });

  it('has no "Your AI" tab when the account may not connect an AI', async () => {
    signIn(true);
    seedProject();
    renderApp('/projects/project-1');
    await screen.findByPlaceholderText('Describe a change…', undefined, timeout);
    expect(screen.queryByRole('tab', { name: 'Your AI' })).not.toBeInTheDocument();
  });

  it("shows a shared project's timeline without the connect card when the account can't connect (TEAMS-PLAN TM7.3)", async () => {
    signIn(true);
    seedProject();
    const publish = {
      id: 'p1',
      author: 'SYSTEM',
      kind: 'MESSAGE',
      clientName: null,
      text: 'Published the site',
      data: { memberChange: 'publish', deploymentId: 'dep-1' },
      readAt: null,
      readBy: null,
      createdAt: new Date().toISOString(),
      actorName: 'Sam',
    };
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({ entries: [publish], before: null, connections: [], team: true }),
      ),
    );
    // The owner's email opens the timeline.
    renderApp('/projects/project-1?timeline=1');
    const tabs = await screen.findAllByRole('tab', undefined, timeout);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Timeline', 'AI chat']);
    await waitFor(() => expect(tabs[0]).toHaveAttribute('aria-selected', 'true'));
    expect(await screen.findByText('published the site')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Connect your AI' })).not.toBeInTheDocument();
  });

  it('with the chat off, the preview shows the AI at work until its first saved change, not the empty project (MF4.12)', async () => {
    signIn(false, ['mcp']);
    seedProject({ firstSiteReady: false, capabilities: ['database', 'users'] });
    let entries: unknown[] = [activity('enable_capability')];
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({
          entries,
          before: null,
          connections: [{ grantId: 'g1', clientName: 'Codex', lastUsedAt: null }],
          working: [
            {
              clientName: 'Codex',
              since: new Date(Date.now() - 2 * 60_000).toISOString(),
              lastAt: new Date().toISOString(),
              doing: 'Reading the site',
            },
          ],
        }),
      ),
    );
    const view = renderApp('/projects/project-1');
    expect(
      await screen.findByText('Building your app', { exact: false }, timeout),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Reading the site').length).toBeGreaterThan(0);
    expect(screen.queryByTitle('Your project')).not.toBeInTheDocument();
    // Its first saved change: the page shows.
    entries = [activity('apply_changes', 'v1')];
    await view.queryClient.invalidateQueries();
    await waitFor(
      () => expect(screen.queryByText(/Building your app/)).not.toBeInTheDocument(),
      timeout,
    );
  });

  it('with the chat on, the preview shows the connected AI at work, then its site at its first save (2026-12-08)', async () => {
    signIn(true, ['mcp']);
    seedProject({ firstSiteReady: false });
    let entries: unknown[] = [activity('enable_capability')];
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({
          entries,
          before: null,
          connections: [{ grantId: 'g1', clientName: 'ChatGPT', lastUsedAt: null }],
          working: [
            {
              clientName: 'ChatGPT',
              since: new Date(Date.now() - 3 * 60_000).toISOString(),
              lastAt: new Date().toISOString(),
              doing: 'Writing the pages',
            },
          ],
        }),
      ),
    );
    const view = renderApp('/projects/project-1');
    // Not our builder's "Tell the AI in the chat": who is building, and what it's doing.
    expect(
      await screen.findByText(
        'It shows here once ChatGPT saves the first version.',
        undefined,
        timeout,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Tell the AI about your project/)).not.toBeInTheDocument();
    entries = [activity('apply_changes', 'v1')];
    await view.queryClient.invalidateQueries();
    await waitFor(
      () => expect(screen.queryByText(/Building your site/)).not.toBeInTheDocument(),
      timeout,
    );
    expect(screen.queryByText(/Your site appears here/)).not.toBeInTheDocument();
  });

  it('with the chat off and nothing built yet, the owner can still look at the page (MF4.12)', async () => {
    signIn(false, ['mcp']);
    seedProject({ firstSiteReady: false });
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({ entries: [], before: null, connections: [] }),
      ),
    );
    renderApp('/projects/project-1');
    await screen.findByText(
      'Once your AI builds it. Connect it on the left to start.',
      undefined,
      timeout,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show the page' }));
    await waitFor(() =>
      expect(screen.queryByText(/Your site appears here/)).not.toBeInTheDocument(),
    );
  });

  it('on a phone with the chat off, the first tab is the changes timeline (MF11.9)', async () => {
    setViewportWidth(390);
    signIn(false, ['mcp']);
    seedProject();
    server.use(http.get('*/api/v1/projects/:projectId/log', () => HttpResponse.json(connected)));
    renderApp('/projects/project-1');
    expect(await screen.findByRole('tab', { name: 'Your AI' }, timeout)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Chat' })).not.toBeInTheDocument();
  });

  it('with the chat off, the connect card stays until the connected AI has written, then the log has the space', async () => {
    signIn(false, ['mcp']);
    seedProject();
    let entries: unknown[] = [];
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () =>
        HttpResponse.json({ ...connected, entries }),
      ),
    );
    const view = renderApp('/projects/project-1');
    expect(
      await screen.findByRole('heading', { name: 'Connect your AI' }, timeout),
    ).toBeInTheDocument();
    // Nothing in the log yet: the card says it all, no empty "MCPs" header under it (you, 2026-12-07).
    expect(screen.queryByText(changesHeader)).not.toBeInTheDocument();
    entries = [
      {
        id: 'e1',
        author: 'APP',
        kind: 'MESSAGE',
        clientName: 'Claude',
        text: 'Starting on the home page.',
        data: {},
        readAt: null,
        readBy: null,
        createdAt: '2026-12-06T10:00:00.000Z',
      },
    ];
    await view.queryClient.invalidateQueries();
    await screen.findByText('Starting on the home page.', undefined, timeout);
    expect(screen.queryByRole('heading', { name: 'Connect your AI' })).not.toBeInTheDocument();
    expect(screen.getByText(changesHeader)).toBeInTheDocument();

    // MF3.9: "+" opens the full steps for one more app; nothing is connected inside the chat (you, 2026-12-23).
    fireEvent.click(screen.getByRole('button', { name: 'Connect another AI' }));
    await waitFor(() => expect(view.url()).toBe('/onboarding/connect?project=project-1'));
  });
});
