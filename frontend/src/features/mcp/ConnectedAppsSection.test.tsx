import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { ConnectedAppsSection } from './ConnectedAppsSection';

const withMcp = { ...testSession, user: { ...testSession.user, features: ['mcp' as const] } };
const connection = {
  id: '0190a000-0000-7000-8000-000000000001',
  appName: 'Claude Code',
  logoUri: null,
  scopes: [{ id: 'projects:read', label: 'See your chosen projects' }],
  allProjects: false,
  projects: [{ id: 'p1', name: 'Pool Pros' }],
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  lastUsedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
};

describe('Connected apps (MCP-SERVER-PLAN 4.2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is hidden for accounts without the feature', () => {
    renderWithProviders(<ConnectedAppsSection />, { session: testSession });
    expect(screen.queryByText('Connected apps')).toBeNull();
  });

  it('lists each app with its projects and permissions, and revokes in one click', async () => {
    let revoked = '';
    let list = [connection];
    server.use(
      http.get(apiUrl('/me'), () => HttpResponse.json(withMcp.user)),
      http.get(apiUrl('/mcp-connections'), () => HttpResponse.json({ connections: list })),
      http.delete(apiUrl('/mcp-connections/:id'), ({ params }) => {
        revoked = String(params.id ?? connection.id);
        list = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderWithProviders(<ConnectedAppsSection />, { session: withMcp });
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('Pool Pros')).toBeInTheDocument();
    expect(screen.getByText('See your chosen projects')).toBeInTheDocument();
    expect(screen.getByText(/Connected 3 days ago, last used 2 hours ago/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(screen.getByText('No apps are connected.')).toBeInTheDocument());
    expect(revoked).toBe(connection.id);
  });
});
