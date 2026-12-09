import type { McpConnectionDto } from '@repo/shared/mcp';
import { fireEvent, screen, within, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keysFor } from '@/features/projects/use-project-sync';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { CONNECTION_POLL_MS } from './api';
import { ConnectYourAi, connectionFor } from './ConnectYourAi';

const PROJECT = '0190a000-0000-7000-8000-000000000001';

function connection(overrides: Partial<McpConnectionDto> = {}): McpConnectionDto {
  return {
    id: 'grant-1',
    appName: 'Claude',
    logoUri: null,
    scopes: [],
    allProjects: false,
    projects: [{ id: PROJECT, name: 'Pool Pros' }],
    createdAt: '2026-12-06T10:00:00.000Z',
    lastUsedAt: null,
    ...overrides,
  };
}

/** The card with the given connections; returns what the connect card told the server (MF3.4). */
function setup(list: McpConnectionDto[] = []) {
  const state = { list, connecting: [] as unknown[] };
  server.use(
    http.get(apiUrl('/mcp-connections'), () => HttpResponse.json({ connections: state.list })),
    http.post(apiUrl('/mcp-connections/connecting'), async ({ request }) => {
      state.connecting.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const rendered = renderWithProviders(
    <ConnectYourAi projectId={PROJECT} projectName="Pool Pros" />,
    { session: testSession },
  );
  return { state, ...rendered };
}

describe('the connect cards (MCP-FIRST-PLAN MF3)', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('shows three cards and other apps on request, and tells the server which project (MF3.2, MF3.4)', async () => {
    const { state } = setup();
    for (const name of ['Claude', 'ChatGPT', 'Gemini']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Cursor' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Other apps' }));
    for (const name of ['Claude Code', 'Codex', 'Antigravity', 'VS Code', 'Cursor']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    await waitFor(() => expect(state.connecting).toEqual([{ projectId: PROJECT }]));
  });

  it("shows only the picked app's steps, with the address to copy, and goes back (MF3.2)", () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: /^Claude/ }));
    expect(screen.getByRole('heading', { name: 'Connect Claude' })).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/mcp`)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Claude to connect');
    expect(screen.queryByText(/chatgpt\.com\/plugins/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Connect Gemini' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use a different app' }));
    expect(screen.getByRole('button', { name: /^Gemini/ })).toBeInTheDocument();
  });

  it('remembers the choice for this account (MF3.2)', () => {
    const first = setup();
    fireEvent.click(screen.getByRole('button', { name: /^Gemini/ }));
    first.unmount();
    setup();
    expect(screen.getByRole('heading', { name: 'Connect Gemini' })).toBeInTheDocument();
  });

  it('says up front what Gemini can not do, and suggests Claude (MF3.5)', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: /^ChatGPT/ }));
    // ChatGPT makes changes on every plan, Free included (2026-12-07).
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use a different app' }));
    fireEvent.click(screen.getByRole('button', { name: /^Gemini/ }));
    expect(screen.getByRole('note')).toHaveTextContent(/personal Google accounts in the US/);
    fireEvent.click(screen.getByRole('button', { name: 'Use a different app' }));
    fireEvent.click(screen.getByRole('button', { name: /^Claude/ }));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('moves on by itself when the app connects, then shows the ready prompt (MF3.3)', async () => {
    const { state, queryClient } = setup();
    fireEvent.click(screen.getByRole('button', { name: /^ChatGPT/ }));
    await screen.findByText(/Waiting for ChatGPT/);
    // The owner approves on the consent page; the server sends `mcp.connection.updated`, which refreshes this.
    state.list = [connection({ appName: 'ChatGPT' })];
    for (const key of keysFor({ type: 'mcp.connection.updated', grantId: 'grant-1' })) {
      void queryClient.invalidateQueries(key);
    }
    expect(await screen.findByRole('heading', { name: /connected$/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'ChatGPT connected' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Connected apps' })).getByText('ChatGPT'),
    ).toBeInTheDocument();
    expect(screen.getByText('Paste this into your AI to start:')).toBeInTheDocument();
    expect(
      screen.getByText(/Open my .* project "Pool Pros" and build it\. Start with get_handoff\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy the message' })).toBeInTheDocument();
  });

  it('lists every app connected to the project, not just the first', async () => {
    setup([
      connection({ id: 'c1', appName: 'Codex' }),
      connection({ id: 'c2', appName: 'Claude Code', allProjects: true, projects: [] }),
    ]);
    const apps = await screen.findByRole('list', { name: 'Connected apps' });
    expect(within(apps).getByText('Codex')).toBeInTheDocument();
    expect(within(apps).getByText('Claude Code')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Codex and Claude Code connected' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Paste this into your AI to start:')).toBeInTheDocument();
  });

  it('connecting another app, from the small menu, waits for a new connection', async () => {
    setup([connection()]);
    await userEvent.click(await screen.findByRole('button', { name: 'Connected app options' }));
    expect(screen.getByRole('menuitem', { name: 'Manage apps' })).toHaveAttribute(
      'href',
      '/account#connected-apps',
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Connect another app' }));
    expect(screen.getByRole('button', { name: /^Gemini/ })).toBeInTheDocument();
  });

  it('a connection to other projects only does not count', async () => {
    setup([connection({ projects: [{ id: 'other', name: 'Salon' }] })]);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Claude/ })).toBeInTheDocument(),
    );
    expect(
      connectionFor([connection({ allProjects: true, projects: [] })], PROJECT),
    ).not.toBeNull();
    expect(connectionFor(undefined, PROJECT)).toBeNull();
  });

  it("shows each app's logo, a plain mark for VS Code", () => {
    const { container } = setup();
    const logo = (id: string) => container.querySelector(`[data-logo="${id}"]`);
    expect(logo('claude')?.tagName).toBe('IMG');
    expect(logo('gemini')?.tagName).toBe('IMG');
    fireEvent.click(screen.getByRole('button', { name: 'Other apps' }));
    expect(logo('claude-code')?.tagName).toBe('IMG');
    // A one-colour logo is drawn in the text colour, so it shows on dark too.
    expect(logo('cursor')?.tagName).toBe('SPAN');
    expect(logo('chatgpt')?.tagName).toBe('SPAN');
    expect(logo('codex')?.tagName).toBe('IMG');
    expect(logo('antigravity')?.tagName).toBe('IMG');
    expect(container.querySelectorAll('[data-logo="generic"]')).toHaveLength(1);
  });

  it('notices a connection even when its event was missed (a server restart): it checks again while waiting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { state } = setup();
      fireEvent.click(screen.getByRole('button', { name: 'Other apps' }));
      fireEvent.click(screen.getByRole('button', { name: /^Claude Code/ }));
      await screen.findByText(/Waiting for Claude Code/);
      // Connected, but no `mcp.connection.updated` reaches this tab.
      state.list = [connection({ appName: 'Claude Code', allProjects: true, projects: [] })];
      await vi.advanceTimersByTimeAsync(CONNECTION_POLL_MS + 100);
      expect(await screen.findByRole('heading', { name: /connected$/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
