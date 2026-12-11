import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { Component } from './transfers';
const token = 'a'.repeat(43);
const path = `/transfers/${token}`;
const invitation = {
  projectId: 'project-1',
  projectName: 'Client portal',
  senderName: 'Sam',
  senderEmail: 'sam@example.com',
  recipientEmail: testSession.user.email,
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  published: true,
  keepSender: false,
};
function setup(signedIn = true) {
  return renderWithProviders(
    <Routes>
      <Route path="/transfers/:token" element={<Component />} />
      <Route path="/projects/:projectId/settings" element={<p>Transferred project settings</p>} />
    </Routes>,
    { route: path, session: signedIn ? testSession : null },
  );
}
describe('transfer invitations', () => {
  it('preserves the destination for login and signup without inspecting the invitation', () => {
    setup(false);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent(path)}`,
    );
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      `/signup?next=${encodeURIComponent(path)}`,
    );
  });
  it('does not accept until explicitly clicked', async () => {
    let accepted = 0;
    server.use(
      http.get(apiUrl(`/project-transfers/${token}`), () => HttpResponse.json(invitation)),
      http.post(apiUrl(`/project-transfers/${token}/accept`), () => {
        accepted++;
        return HttpResponse.json({ projectId: 'project-1' });
      }),
    );
    setup();
    expect(await screen.findByText('Client portal', { exact: false })).toBeInTheDocument();
    expect(accepted).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Accept ownership' }));
    expect(await screen.findByText('Transferred project settings')).toBeInTheDocument();
    expect(accepted).toBe(1);
  });
  it('offers switching accounts without exposing project information on a mismatch', async () => {
    server.use(
      http.get(
        apiUrl(`/project-transfers/${token}`),
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
    setup();
    expect(await screen.findByRole('button', { name: 'Switch account' })).toBeInTheDocument();
    expect(screen.queryByText('Client portal')).not.toBeInTheDocument();
  });
  it('keeps acceptance available and explains a plan failure', async () => {
    server.use(
      http.get(apiUrl(`/project-transfers/${token}`), () => HttpResponse.json(invitation)),
      http.post(apiUrl(`/project-transfers/${token}/accept`), () =>
        HttpResponse.json(
          { error: { code: 'TRANSFER_NEEDS_PLAN', message: 'Your plan needs capacity.' } },
          { status: 409 },
        ),
      ),
    );
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Accept ownership' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Your plan needs capacity.'),
    );
    expect(screen.getByRole('link', { name: 'Manage your plan' })).toHaveAttribute(
      'href',
      '/billing',
    );
  });
});
