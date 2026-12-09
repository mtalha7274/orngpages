import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { leaveTo } from '@/features/mcp/leave';
import { Component } from './oauth-authorize';

vi.mock('@/features/mcp/leave', () => ({ leaveTo: vi.fn<(url: string) => void>() }));

const view = {
  available: true,
  nonce: 'nonce-1',
  client: {
    name: 'Claude Code',
    logoUri: null,
    clientUri: null,
    redirectHost: 'localhost:51544',
    verified: true,
  },
  scopes: [
    { id: 'projects:read', label: 'See your chosen projects' },
    { id: 'projects:write', label: 'Change the files of your chosen projects' },
    { id: 'contacts:read', label: 'See what visitors sent you in your chosen projects' },
  ],
  projects: [
    { id: 'p1', name: 'Pool Pros', status: 'PUBLISHED' },
    { id: 'p2', name: 'Salon Rose', status: 'DRAFT' },
  ],
  preselectedProjectIds: [],
};

function setup(body: unknown = view) {
  const posted: unknown[] = [];
  server.use(
    http.get(apiUrl('/oauth/consent/req-1'), () => HttpResponse.json(body as object)),
    http.post(apiUrl('/oauth/consent/req-1'), async ({ request }) => {
      posted.push(await request.json());
      return HttpResponse.json({ redirectTo: 'http://localhost:51544/callback?code=x' });
    }),
  );
  const assign = vi.mocked(leaveTo);
  renderWithProviders(
    <Routes>
      <Route path="/oauth/authorize" element={<Component />} />
    </Routes>,
    { route: '/oauth/authorize?request=req-1', session: testSession },
  );
  return { posted, assign };
}

describe('the consent page (MCP-SERVER-PLAN 4.2)', () => {
  afterEach(() => {
    vi.mocked(leaveTo).mockClear();
  });

  it('names the app and where it goes back, with no project picked and contacts never ticked', async () => {
    setup();
    expect(await screen.findByText(/Claude Code wants to connect/)).toBeInTheDocument();
    expect(screen.getByText('localhost:51544')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Pool Pros' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Salon Rose' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /See what visitors sent you/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'See your chosen projects' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeDisabled();
  });

  it('sends what the owner picked, then goes back to the app', async () => {
    const { posted, assign } = setup();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Pool Pros' }));
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Change the files of your chosen projects' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('http://localhost:51544/callback?code=x'),
    );
    expect(posted).toEqual([
      {
        nonce: 'nonce-1',
        approve: true,
        scopes: ['projects:read'],
        projectIds: ['p1'],
        allProjects: false,
      },
    ]);
  });

  it('ticks the project the owner came from, which they can untick (MCP-FIRST-PLAN MF3.4)', async () => {
    const { posted } = setup({ ...view, preselectedProjectIds: ['p2'] });
    expect(await screen.findByRole('checkbox', { name: 'Salon Rose' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Pool Pros' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ projectIds: ['p2'], allProjects: false });
  });

  it('says no without sending any choice', async () => {
    const { posted } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(posted).toEqual([{ nonce: 'nonce-1', approve: false }]));
  });

  it('offers only Deny when the account cannot connect apps yet', async () => {
    setup({ ...view, available: false });
    expect(await screen.findByText(/isn.t available for your account yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeEnabled();
  });

  it('explains an expired link', async () => {
    server.use(
      http.get(apiUrl('/oauth/consent/req-1'), () => new HttpResponse(null, { status: 404 })),
    );
    renderWithProviders(
      <Routes>
        <Route path="/oauth/authorize" element={<Component />} />
      </Routes>,
      { route: '/oauth/authorize?request=req-1', session: testSession },
    );
    expect(await screen.findByText('This link has expired')).toBeInTheDocument();
  });
});
