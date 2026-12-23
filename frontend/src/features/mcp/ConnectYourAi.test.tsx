import type { McpConnectionDto } from '@repo/shared/mcp';
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

function setup(list: McpConnectionDto[] = []) {
  const state = { list };
  server.use(
    http.get(apiUrl('/mcp-connections'), () => HttpResponse.json({ connections: state.list })),
  );
  const rendered = renderWithProviders(
    <ConnectYourAi projectId={PROJECT} projectName="Pool Pros" />,
    { session: testSession },
  );
  return { state, ...rendered };
}

describe('the connect card in the builder (MCP-FIRST-PLAN MF3)', () => {
  it('sends the owner to the full steps, and connects nothing itself (you, 2026-12-23)', async () => {
    setup();
    // Until it's known, it says neither.
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Connect your AI' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      `/onboarding/connect?project=${PROJECT}`,
    );
    expect(screen.queryByText(/\/mcp$/)).not.toBeInTheDocument();
  });

  it('moves on by itself when the app connects, then shows the ready prompt (MF3.3)', async () => {
    const { state, queryClient } = setup();
    await screen.findByRole('heading', { name: 'Connect your AI' });
    // The owner approves on the consent page; the server sends `mcp.connection.updated`, which refreshes this.
    state.list = [connection({ appName: 'ChatGPT' })];
    for (const key of keysFor({ type: 'mcp.connection.updated', grantId: 'grant-1' })) {
      void queryClient.invalidateQueries(key);
    }
    expect(await screen.findByRole('heading', { name: 'ChatGPT connected' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Connected apps' })).getByText('ChatGPT'),
    ).toBeInTheDocument();
    expect(screen.getByText('Paste this into your AI to start:')).toBeInTheDocument();
    expect(
      screen.getByText(/Open my .* project "Pool Pros" and build it\. Start with get_handoff\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy the message' })).toBeInTheDocument();
  });

  it('lists every app connected to the project, and leads to the steps for one more', async () => {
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
    await userEvent.click(screen.getByRole('button', { name: 'Connected app options' }));
    expect(screen.getByRole('menuitem', { name: 'Manage apps' })).toHaveAttribute(
      'href',
      '/account#connected-apps',
    );
    expect(screen.getByRole('menuitem', { name: 'Connect another app' })).toHaveAttribute(
      'href',
      `/onboarding/connect?project=${PROJECT}`,
    );
  });

  it('a connection to other projects only does not count', async () => {
    setup([connection({ projects: [{ id: 'other', name: 'Salon' }] })]);
    expect(await screen.findByRole('heading', { name: 'Connect your AI' })).toBeInTheDocument();
    expect(
      connectionFor([connection({ allProjects: true, projects: [] })], PROJECT),
    ).not.toBeNull();
    expect(connectionFor(undefined, PROJECT)).toBeNull();
  });

  it('notices a connection even when its event was missed (a server restart): it checks again while waiting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { state } = setup();
      await screen.findByRole('heading', { name: 'Connect your AI' });
      // Connected, but no `mcp.connection.updated` reaches this tab.
      state.list = [connection({ appName: 'Claude Code', allProjects: true, projects: [] })];
      await vi.advanceTimersByTimeAsync(CONNECTION_POLL_MS + 100);
      expect(await screen.findByRole('heading', { name: /connected$/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
