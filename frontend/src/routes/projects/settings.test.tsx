import type { Project, ProjectTransfer } from '@repo/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { settingsKey } from '@/features/projects/settings-api';
import { queryKeys } from '@/lib/api/query-keys';
import { apiUrl, buildProject } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './settings';

function setup(
  transfer: ProjectTransfer | null = null,
  domainReady = true,
  overrides: Partial<Project> = {},
  hash = '',
) {
  const project = buildProject({ status: 'PUBLISHED', liveContentVersion: 1, ...overrides });
  const client = createTestQueryClient();
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  client.setQueryData(queryKeys.project(project.id), project);
  client.setQueryData(queryKeys.projects(), [project]);
  client.setQueryData(settingsKey(project.id), {
    owner: { name: 'Sam Owner', email: 'owner@example.com' },
    transfer,
  });
  if (domainReady) client.setQueryData(queryKeys.domain(project.id), null);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/settings" element={<Component />} />
      <Route path="/projects/:projectId/integrations/github" element={<p>GitHub’s page</p>} />
    </Routes>,
    { route: `/projects/${project.id}/settings${hash}`, queryClient: client },
  );
  return { project, client };
}

describe('project settings', () => {
  it('sends links to the old GitHub section to its page under Integrations (EB6.17)', async () => {
    setup(null, true, {}, '#github');
    expect(await screen.findByText('GitHub’s page')).toBeInTheDocument();
  });
  it('shows no address before the first publish (2026-12-13)', () => {
    setup(null, true, { status: 'DRAFT', liveContentVersion: null });
    expect(screen.getByText('Not live yet')).toBeInTheDocument();
    expect(screen.queryByText('crystal-clear-pools.lvh.me:3001')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy platform address' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });
  it('shows an offline site as offline, its address still changeable', () => {
    setup(null, true, { status: 'UNPUBLISHED', liveContentVersion: 1 });
    // The status pill and the address row both say Offline.
    expect(screen.getAllByText('Offline')).toHaveLength(2);
    expect(screen.queryByText('crystal-clear-pools.lvh.me:3001')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
  });
  it('shows general project details, domains and owner without a store', () => {
    setup();
    expect(screen.getByRole('textbox', { name: 'Project name' })).toHaveValue(
      'Crystal Clear Pools',
    );
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();
    expect(screen.getByText('crystal-clear-pools.lvh.me:3001')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Domains' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Currency' })).not.toBeInTheDocument();
    expect(screen.queryByText('Delivery')).not.toBeInTheDocument();
  });
  it('discards changes and rejects a blank name', () => {
    setup();
    const name = screen.getByRole('textbox', { name: 'Project name' });
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    fireEvent.change(name, { target: { value: 'Changed' } });
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(name).toHaveValue('Crystal Clear Pools');
    fireEvent.change(name, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a project name');
  });
  it('trims and saves the name, updating the project and invalidating lists', async () => {
    const { project, client } = setup();
    let body: unknown;
    server.use(
      http.patch(apiUrl(`/projects/${project.id}`), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...project, name: 'Client portal' });
      }),
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), {
      target: { value: '  Client portal  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Project name' })).toHaveValue('Client portal'),
    );
    expect(body).toEqual({ name: 'Client portal' });
    expect(client.getQueryData(queryKeys.project(project.id))).toMatchObject({
      name: 'Client portal',
    });
    expect(client.getQueryState(queryKeys.projects())?.isInvalidated).toBe(true);
    // Saved: nothing to save or discard, so the buttons go away.
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });
  it('keeps the draft when saving fails', async () => {
    const { project } = setup();
    server.use(
      http.patch(apiUrl(`/projects/${project.id}`), () =>
        HttpResponse.json(
          { error: { code: 'OFFLINE', message: 'Try again later' } },
          { status: 503 },
        ),
      ),
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), {
      target: { value: 'Keep this draft' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again later');
    expect(screen.getByRole('textbox', { name: 'Project name' })).toHaveValue('Keep this draft');
  });
  it('transfers in a popup that says what moves before anything is sent', async () => {
    const { project } = setup();
    let sends = 0;
    const transfer: ProjectTransfer = {
      id: 'transfer-1',
      recipientEmail: 'client@example.com',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      sentAt: null,
      lastAttemptAt: new Date().toISOString(),
      delivery: 'failed',
      keepSender: false,
    };
    server.use(
      http.post(apiUrl(`/projects/${project.id}/transfer`), async ({ request }) => {
        sends++;
        expect(await request.json()).toEqual({ email: 'client@example.com' });
        return HttpResponse.json(transfer);
      }),
      http.get(apiUrl(`/projects/${project.id}/settings`), () =>
        HttpResponse.json({
          owner: { name: 'Sam Owner', email: 'owner@example.com' },
          transfer: sends > 0 ? transfer : null,
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Transfer' }));
    const dialog = screen.getByRole('dialog', { name: 'Transfer ownership' });
    expect(dialog).toHaveTextContent('secrets and payment connections');
    const email = within(dialog).getByRole('textbox', { name: 'New owner’s email' });
    fireEvent.change(email, { target: { value: 'not an email' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await within(dialog).findByText('Enter a valid email.')).toBeInTheDocument();
    expect(sends).toBe(0);
    fireEvent.change(email, { target: { value: 'client@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(sends).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('client@example.com')).toBeInTheDocument();
  });
  it('shows failed delivery and supports cancelling a pending invitation', async () => {
    const transfer: ProjectTransfer = {
      id: 'transfer-1',
      recipientEmail: 'client@example.com',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      sentAt: null,
      lastAttemptAt: new Date().toISOString(),
      delivery: 'failed',
      keepSender: false,
    };
    const { project, client } = setup(transfer);
    let cancelled = false;
    server.use(
      http.delete(apiUrl(`/projects/${project.id}/transfer`), () => {
        cancelled = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('could not be sent');
    expect(screen.getByRole('button', { name: /Resend in/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel invitation' }));
    await waitFor(() => expect(cancelled).toBe(true));
    await waitFor(() =>
      expect(client.getQueryData(settingsKey(project.id))).toMatchObject({ transfer: null }),
    );
  });
  it('does not let a domain failure block the name form', async () => {
    server.use(
      http.get(apiUrl('/projects/project-1/domain'), () =>
        HttpResponse.json(
          { error: { code: 'UNAVAILABLE', message: 'Unavailable' } },
          { status: 500 },
        ),
      ),
    );
    setup(null, false);
    expect(await screen.findByText('Domain details didn’t load.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Project name' })).toBeEnabled();
  });
});
