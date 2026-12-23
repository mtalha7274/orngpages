import type { Project } from '@repo/shared';
import type { LogEntryDto, LogPageDto } from '@repo/shared/mcp';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { buildProject, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { queryKeys } from '@/lib/api/query-keys';
import { useLiveStore } from '@/features/agent/live-store';
import { groupEntries, ProjectLogPanel } from './ProjectLogPanel';

const AT = '2026-12-06T10:00:00.000Z';

function entry(overrides: Partial<LogEntryDto>): LogEntryDto {
  return {
    id: `e-${Math.random()}`,
    author: 'APP',
    kind: 'MESSAGE',
    clientName: 'Claude',
    text: '',
    data: {},
    readAt: null,
    readBy: null,
    createdAt: AT,
    ...overrides,
  };
}

/** Serves one log page, and records what the panel sends. */
function serve(page: Partial<LogPageDto>) {
  const sent: { path: string; body: unknown }[] = [];
  const state: LogPageDto = { entries: [], before: null, connections: [], ...page };
  server.use(
    http.get('*/api/v1/projects/:projectId/log', () => HttpResponse.json(state)),
    http.post('*/api/v1/projects/:projectId/log/*', async ({ request }) => {
      const body = await request.json();
      sent.push({ path: new URL(request.url).pathname, body });
      return HttpResponse.json(entry({ author: 'OWNER', text: 'ok' }));
    }),
    http.post('*/api/v1/projects/:projectId/code/versions/redo-many', async ({ request }) => {
      const body = (await request.json()) as { versionIds: string[] };
      sent.push({ path: 'redo-many', body });
      return HttpResponse.json({ redone: body.versionIds, stopped: null, contentVersion: 3 });
    }),
    http.post('*/api/v1/projects/:projectId/code/versions/:versionId/redo', ({ params }) => {
      sent.push({ path: `redo:${String(params.versionId)}`, body: null });
      return HttpResponse.json({ ok: true });
    }),
    http.post('*/api/v1/projects/:projectId/code/versions/revert-many', async ({ request }) => {
      const body = (await request.json()) as { versionIds: string[] };
      sent.push({ path: 'revert-many', body });
      return HttpResponse.json({ undone: body.versionIds, stopped: null, contentVersion: 2 });
    }),
    http.post('*/api/v1/projects/:projectId/code/versions/:versionId/revert', ({ params }) => {
      sent.push({ path: `revert:${String(params.versionId)}`, body: null });
      return HttpResponse.json({ ok: true });
    }),
  );
  return sent;
}

const claude = [{ grantId: 'g1', clientName: 'Claude', lastUsedAt: AT }];

/** The timeline's header: "MCPs", and the connected apps for screen readers ("MCPs: Claude"). */
const changesFrom = (names: string) => (_: string, element: Element | null) =>
  element?.tagName === 'P' && element.textContent === `MCPs: ${names}`;

describe('the shared log panel (MCP-FIRST-PLAN MF4.6)', () => {
  it('with nothing connected, says so; the log has no message field (MF4.14)', async () => {
    const sent = serve({});
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    await screen.findByText(/Connect your AI to start/);
    expect(screen.getByText('No AI connected yet')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it('with an app connected, still no field: the owner talks to it in its own chat', async () => {
    serve({ connections: claude });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    expect(
      await screen.findByText('Your AI’s changes show here, each with a picture and Undo.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'At work' })).not.toBeInTheDocument();
  });

  it('keeps the bar with the connected apps above what scrolls (you, 2026-12-23)', async () => {
    serve({ connections: claude, entries: [entry({ text: 'The home page is ready.' })] });
    renderWithProviders(<ProjectLogPanel projectId="project-1" lead={<p>Your site</p>} />, {
      session: testSession,
    });
    const scrolling = (await screen.findByText('The home page is ready.')).closest(
      '.overflow-y-auto',
    );
    expect(scrolling).toContainElement(screen.getByText('Your site'));
    expect(scrolling).not.toContainElement(screen.getByText(changesFrom('Claude')));
    expect(scrolling).not.toContainElement(screen.getByRole('button', { name: 'Download log' }));
  });

  it('keeps the log on screen when a refresh fails', async () => {
    serve({ connections: claude, entries: [entry({ text: 'The home page is ready.' })] });
    const { queryClient } = renderWithProviders(<ProjectLogPanel projectId="project-1" />, {
      session: testSession,
    });
    await screen.findByText('The home page is ready.');
    server.use(
      http.get('*/api/v1/projects/:projectId/log', () => HttpResponse.json({}, { status: 500 })),
    );
    await queryClient.invalidateQueries({ queryKey: queryKeys.projectLog('project-1') });
    await waitFor(() =>
      expect(queryClient.getQueryState(queryKeys.projectLog('project-1'))?.status).toBe('error'),
    );
    expect(screen.getByText('The home page is ready.')).toBeInTheDocument();
    expect(screen.getByText(changesFrom('Claude'))).toBeInTheDocument();
  });

  it("shows the owner's message queued, with Send now for the line to paste, then read", async () => {
    serve({
      connections: claude,
      entries: [
        entry({ id: 'm1', author: 'OWNER', clientName: null, text: 'Add prices' }),
        entry({
          id: 'm2',
          author: 'OWNER',
          clientName: null,
          text: 'And a map',
          readAt: AT,
          readBy: 'Claude',
        }),
      ],
    });
    // The owner's own project: Send now is for the viewer's own words.
    serveProject({});
    const onSendNow = vi.fn<() => void>();
    renderWithProviders(<ProjectLogPanel projectId="project-1" onSendNow={onSendNow} />, {
      session: testSession,
    });
    await screen.findByText('Add prices');
    // Queued, and Send now (the popup with the line to paste).
    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'About waiting' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Send now' }));
    expect(onSendNow).toHaveBeenCalledTimes(1);
    // Each of the owner's messages can be copied, from the end of its line.
    expect(screen.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2);
    // Only on the queued one: the read message has none.
    expect(screen.getAllByRole('button', { name: 'Send now' })).toHaveLength(1);
    expect(screen.queryByText(/next time it works/)).not.toBeInTheDocument();
    expect(screen.getByText(/Read by Claude/)).toBeInTheDocument();
    expect(screen.getByText(changesFrom('Claude'))).toBeInTheDocument();
  });

  it('shows a change to the owner’s Supabase that waits, with the way to it (EXTERNAL-BACKEND-PLAN EB4.3)', async () => {
    serve({
      connections: claude,
      entries: [
        entry({
          kind: 'CARD',
          data: {
            card: 'approval',
            changeId: '7c0d2f0e-3a55-4a3e-9a55-6a4f6d1b2c02',
            title: 'Delete the table old_bookings',
            risks: ['It deletes 134 rows for good.'],
            expiresAt: AT,
            answer: null,
          },
        }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    expect(await screen.findByText('Waits for your yes')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Look at it' })).toHaveAttribute(
      'href',
      '/projects/project-1/integrations/supabase',
    );
  });

  it("shows the app's work as a card: what changed in plain words, a picture, Undo for all of it or one save (MF11.9)", async () => {
    const sent = serve({
      connections: claude,
      entries: [
        entry({ text: 'Built the **home page**.' }),
        entry({
          kind: 'ACTIVITY',
          text: 'Changed 2 files · Checked',
          data: {
            steps: [
              {
                tool: 'write_file',
                label: 'Changed 1 file',
                at: AT,
                paths: ['src/sections/Hero.tsx'],
                versionId: 'v1',
                changes: { pages: [{ path: '/pricing', title: 'Pricing', parts: ['Hero'] }] },
              },
              {
                tool: 'apply_changes',
                label: 'Changed 1 file',
                at: AT,
                paths: ['theme.json'],
                versionId: 'v2',
                changes: { theme: true },
              },
              { tool: 'run_check', label: 'Checked', at: AT },
              { tool: 'enable_capability', label: 'Turned on Users', at: AT },
            ],
            picture: {
              url: 'https://assets.example/v2.webp',
              path: '/pricing',
              versionId: 'v2',
              at: AT,
            },
          },
        }),
        entry({ kind: 'NOTE', text: '**Goal**\nA site for Pool Pros' }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    await screen.findByText('home page');
    const card = screen.getByRole('article', { name: "Claude's changes" });
    expect(card).toHaveTextContent(
      'Turned on Users. Changed the hero on the Pricing page and the colours and fonts.',
    );
    expect(within(card).getByRole('img')).toHaveAttribute('src', 'https://assets.example/v2.webp');
    // The square picture opens big; "Show on page" there shows its page in the preview.
    fireEvent.click(within(card).getByRole('button', { name: 'See the page bigger' }));
    const big = await screen.findByRole('dialog', { name: "The page after Claude's changes" });
    expect(within(big).getByRole('img')).toHaveAttribute('src', 'https://assets.example/v2.webp');
    fireEvent.click(within(big).getByRole('button', { name: 'Show on page' }));
    expect(useLiveStore.getState().byProject['project-1']?.pendingHighlight).toMatchObject({
      path: '/pricing',
    });
    // Undo for the whole card asks first; then newest save first.
    fireEvent.click(within(card).getByRole('button', { name: 'Undo' }));
    const ask = await screen.findByRole('dialog', { name: "Undo Claude's changes?" });
    expect(ask).toHaveTextContent(
      'The site goes back to how it was before these 2 changes. Records and settings stay as they are.',
    );
    expect(sent.some((item) => item.path === 'revert-many')).toBe(false);
    fireEvent.click(within(ask).getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(sent).toContainEqual({ path: 'revert-many', body: { versionIds: ['v2', 'v1'] } }),
    );
    // One save, from the details.
    fireEvent.click(within(card).getByRole('button', { name: 'See more' }));
    // The step in words; its files are in the tooltip.
    expect(screen.getByTitle('Hero.tsx')).toHaveTextContent('Changed the hero on the Pricing page');
    fireEvent.click(within(card).getAllByRole('button', { name: 'Undo' })[0]!);
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Undo this change?' })).getByRole('button', {
        name: 'Undo',
      }),
    );
    await waitFor(() => expect(sent).toContainEqual({ path: 'revert:v1', body: null }));
    // Closing folds the details away first (you, 2026-12-07), then they go.
    const details = within(card).getByRole('button', { name: 'See less' });
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'false');
    const folding = screen.getByTitle('Hero.tsx').closest('.grid')!;
    expect(folding).toHaveClass('grid-rows-[0fr]');
    fireEvent.transitionEnd(folding);
    expect(screen.queryByTitle('Hero.tsx')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Handoff note/ }));
    expect(await screen.findByText('A site for Pool Pros')).toBeInTheDocument();
  });

  it("says plainly where a card's Undo had to stop (MF11.10)", async () => {
    serve({
      connections: claude,
      entries: [
        entry({
          kind: 'ACTIVITY',
          data: {
            steps: [
              { tool: 'write_file', label: 'Changed 1 file', at: AT, versionId: 'v1' },
              { tool: 'write_file', label: 'Changed 1 file', at: AT, versionId: 'v2' },
            ],
          },
        }),
      ],
    });
    server.use(
      http.post('*/api/v1/projects/:projectId/code/versions/revert-many', () =>
        HttpResponse.json({
          undone: ['v2'],
          stopped: {
            versionId: 'v1',
            code: 'CONFLICT',
            message:
              "src/Note.tsx was changed again after this, so it can't be undone automatically.",
          },
          contentVersion: 3,
        }),
      ),
    );
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    const card = await screen.findByRole('article', { name: "Claude's changes" });
    fireEvent.click(within(card).getByRole('button', { name: 'Undo' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Undo' }),
    );
    expect(
      await screen.findByText(
        "Undid 1 of 2 changes. src/Note.tsx was changed again after this, so it can't be undone automatically.",
      ),
    ).toBeInTheDocument();
  });

  it('an undone card says so, has no Undo, and offers Redo for it and for each save', async () => {
    const sent = serve({
      connections: claude,
      undone: ['v1'],
      entries: [
        entry({
          kind: 'ACTIVITY',
          data: {
            steps: [{ tool: 'write_file', label: 'Changed 1 file', at: AT, versionId: 'v1' }],
          },
        }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    const card = await screen.findByRole('article', { name: "Claude's changes" });
    expect(within(card).getByText('Undone')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    // A save from before the words were stored still says what it did.
    expect(card).toHaveTextContent('Changed 1 file');
    fireEvent.click(within(card).getByRole('button', { name: 'Redo' }));
    await waitFor(() =>
      expect(sent).toContainEqual({ path: 'redo-many', body: { versionIds: ['v1'] } }),
    );
    fireEvent.click(within(card).getByRole('button', { name: 'See more' }));
    fireEvent.click(within(card).getAllByRole('button', { name: 'Redo' })[0]!);
    await waitFor(() => expect(sent).toContainEqual({ path: 'redo:v1', body: null }));
  });

  it("asks the app's question in the dock and sends each answer", async () => {
    const sent = serve({
      connections: claude,
      entries: [
        entry({
          id: 'card-1',
          kind: 'CARD',
          text: 'Your phone',
          data: {
            card: 'details',
            title: 'Your phone',
            intro: null,
            fields: [{ key: 'phone', label: 'Phone', type: 'phone', required: false }],
            answer: null,
          },
        }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    await screen.findByText(/Phone/);
    const input = screen.getAllByRole('textbox')[0]!;
    fireEvent.change(input, { target: { value: '+1 512 834 2671' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(sent).toContainEqual({
        path: '/api/v1/projects/project-1/log/cards/card-1/details',
        body: { answers: ['+1 512 834 2671'] },
      }),
    );
  });

  it('opens a long reply with More and closes it with Less, folding before the cut returns (you, 2026-12-07)', async () => {
    const long = `Refreshed the homepage. ${'More words about the change. '.repeat(25)}`;
    serve({
      connections: claude,
      entries: [
        entry({
          id: 'a1',
          kind: 'ACTIVITY',
          data: { steps: [{ tool: 'run_check', label: 'Checked', at: AT }] },
        }),
        entry({ id: 'm1', text: long, createdAt: '2026-12-06T10:01:00.000Z' }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    const reply = (await screen.findByText(/Refreshed the homepage/)).closest('[data-reply]')!;
    expect(reply).toHaveClass('line-clamp-6');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(reply).not.toHaveClass('line-clamp-6');
    const less = screen.getByRole('button', { name: 'Less' });
    expect(less).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(less);
    // Still open while it folds; the cut returns when the fold ends.
    expect(reply).not.toHaveClass('line-clamp-6');
    fireEvent.transitionEnd(reply);
    expect(reply).toHaveClass('line-clamp-6');
  });

  it("shows what the owner asked in their AI's own chat as their message, and its reply on the work's card", async () => {
    serve({
      connections: claude,
      entries: [
        entry({ id: 'r1', kind: 'REQUEST', text: 'Make it white', createdAt: AT }),
        entry({
          id: 'a1',
          kind: 'ACTIVITY',
          text: 'Read 4 files · Changed 2 files',
          createdAt: AT,
          data: {
            reads: 4,
            steps: [
              {
                tool: 'apply_changes',
                label: 'Changed 2 files',
                at: '2026-12-06T10:07:00.000Z',
                paths: ['theme.json', 'src/styles.css'],
                versionId: 'v1',
              },
            ],
          },
        }),
        entry({ id: 'p1', kind: 'PROGRESS', text: 'Testing it now', createdAt: AT }),
        entry({ id: 'm1', text: 'The site is white.', createdAt: '2026-12-06T10:08:00.000Z' }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    await screen.findByText('Make it white');
    expect(screen.getByText('In Claude')).toBeInTheDocument();
    const card = screen.getByRole('article', { name: "Claude's changes" });
    expect(card).toHaveTextContent('Changed 2 files');
    expect(card).toHaveTextContent('7m');
    // A note on where it was is folded away once it replied; the reply is on the card.
    expect(screen.queryByText('Testing it now')).not.toBeInTheDocument();
    expect(within(card).getByText('The site is white.')).toBeInTheDocument();
  });

  it('keeps its latest note in view while it works, with what it is doing at the bottom', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T10:04:00.000Z'));
    try {
      serve({
        connections: claude,
        entries: [entry({ id: 'p1', kind: 'PROGRESS', text: 'Building the shelf page' })],
        working: [
          {
            clientName: 'Claude',
            since: AT,
            lastAt: '2026-12-06T10:03:30.000Z',
            doing: 'Changing the site',
          },
        ],
      });
      renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
      expect(await screen.findByText('Building the shelf page')).toBeInTheDocument();
      expect(screen.getByRole('list', { name: 'At work' })).toHaveTextContent(
        'Claude is working · Changing the site · 4m',
      );
      // The newest card shimmers while it works.
      expect(screen.getByRole('article', { name: "Claude's changes" })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('with several apps, names them all and offers to connect one more', async () => {
    serve({
      connections: [...claude, { grantId: 'g2', clientName: 'Cursor', lastUsedAt: null }],
    });
    renderWithProviders(
      <Routes>
        <Route path="/" element={<ProjectLogPanel projectId="project-1" connectPath="/steps" />} />
        <Route path="/steps" element="The steps" />
      </Routes>,
      { session: testSession },
    );
    expect(await screen.findByText(changesFrom('Claude, Cursor'))).toBeInTheDocument();
    expect(screen.getByTitle('Claude')).toBeInTheDocument();
    expect(screen.getByTitle('Cursor')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect another AI' }));
    expect(await screen.findByText('The steps')).toBeInTheDocument();
  });

  it('two apps at once: each on its own line at the bottom, and each keeps its own work line (MF4.14)', async () => {
    const at = (minute: number) => new Date(Date.parse(AT) + minute * 60_000).toISOString();
    const work = (id: string, clientName: string, minute: number) =>
      entry({
        id,
        kind: 'ACTIVITY',
        clientName,
        text: 'Changed 1 file',
        createdAt: at(minute),
        data: { steps: [] },
      });
    const entries = [work('a', 'Codex', 0), work('b', 'Claude Code', 1), work('c', 'Codex', 2)];
    // The other app's steps in between don't split an app's line.
    expect(
      groupEntries(entries).map((item) =>
        item.type === 'work' ? item.entries.map((e) => e.id) : [],
      ),
    ).toEqual([['a', 'c'], ['b']]);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(at(3)));
    try {
      serve({
        connections: [
          { grantId: 'g1', clientName: 'Codex', lastUsedAt: at(2) },
          { grantId: 'g2', clientName: 'Claude Code', lastUsedAt: at(1) },
        ],
        entries,
        working: [
          { clientName: 'Codex', since: at(0), lastAt: at(2), doing: 'Changing the site' },
          { clientName: 'Claude Code', since: at(1), lastAt: at(1), doing: 'Checking the site' },
        ],
      });
      renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
      const lines = within(await screen.findByRole('list', { name: 'At work' })).getAllByRole(
        'listitem',
      );
      expect(lines.map((line) => line.textContent)).toEqual([
        'Codex is working · Changing the site · 3m',
        'Claude Code is working · Checking the site · 2m',
      ]);
      for (const app of ['Codex', 'Claude Code']) {
        expect(screen.getByRole('article', { name: `${app}'s changes` })).toHaveAttribute(
          'aria-busy',
          'true',
        );
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a new card after a pause, and shows nothing at the bottom for an app gone quiet', async () => {
    const at = (minute: number) => new Date(Date.parse(AT) + minute * 60_000).toISOString();
    const work = (id: string, minute: number) =>
      entry({
        id,
        kind: 'ACTIVITY',
        text: 'Changed 1 file',
        createdAt: at(minute),
        data: { steps: [] },
      });
    expect(
      groupEntries([work('a', 0), work('b', 2), work('c', 20)]).map((item) =>
        item.type === 'work' ? item.entries.map((e) => e.id) : [],
      ),
    ).toEqual([['a', 'b'], ['c']]);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(at(20)));
    try {
      serve({
        connections: claude,
        entries: [work('a', 0)],
        working: [
          {
            clientName: 'Codex',
            since: at(0),
            lastAt: at(13),
            doing: 'Checking the site',
            until: at(18),
          },
        ],
      });
      renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
      await screen.findByRole('article', { name: "Claude's changes" });
      // You, 2026-12-06: no "was last active" line; only apps at work now show at the bottom.
      expect(screen.queryByRole('list', { name: 'At work' })).not.toBeInTheDocument();
      expect(screen.queryByText(/was last active/)).not.toBeInTheDocument();
      expect(screen.getByRole('article', { name: "Claude's changes" })).not.toHaveAttribute(
        'aria-busy',
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

function serveProject(project: Partial<Project>) {
  server.use(
    http.get('*/api/v1/projects/:projectId', () => HttpResponse.json(buildProject(project))),
  );
}

describe("a member's publish (TEAMS-PLAN TM7)", () => {
  const card = entry({
    id: 'p1',
    author: 'SYSTEM',
    clientName: null,
    text: 'Published the site',
    data: { memberChange: 'publish', deploymentId: 'dep-2' },
    actorName: 'Sam',
  });

  it('offers the owner Undo while the version is live, and sends it', async () => {
    serve({ entries: [card], liveDeploymentId: 'dep-2' });
    serveProject({});
    const undone: string[] = [];
    server.use(
      http.post(
        '*/api/v1/projects/:projectId/deployments/:deploymentId/undo-member-publish',
        ({ params }) => {
          undone.push(String(params.deploymentId));
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    expect(await screen.findByText('published the site')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(undone).toEqual(['dep-2']));
  });

  it('shows no Undo once another version is live, or to a member', async () => {
    serve({ entries: [card], liveDeploymentId: 'dep-3' });
    serveProject({});
    const view = renderWithProviders(<ProjectLogPanel projectId="project-1" />, {
      session: testSession,
    });
    await screen.findByText('published the site');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    view.unmount();

    serve({ entries: [card], liveDeploymentId: 'dep-2' });
    serveProject({ access: { rights: ['view', 'publish'], ownerName: 'Pat' } });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    await screen.findByText('published the site');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});
