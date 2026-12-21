import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { ReactElement } from 'react';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { CapabilityPalette } from '@/features/capabilities/CapabilityPalette';
import { DataExportSettings } from '@/features/data-export/DataExportSettings';
import { queryKeys } from '@/lib/api/query-keys';
import { Component as DatabasePage } from '@/routes/projects/database';
import { Component as FilesPage } from '@/routes/projects/files';
import { Component as UsersPage } from '@/routes/projects/users';
import { buildProject } from '@/test/fixtures';
import { NO_BACKEND } from '@/test/msw/handlers/backend';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';

const REF = 'abcdefghijklmnopqrst';
const DASHBOARD = `https://supabase.com/dashboard/project/${REF}`;
const AT = '2026-12-21T10:00:00.000Z';

/** EXTERNAL-BACKEND-PLAN EB6.5: the screens of our own database, on a project whose app is on Supabase. */
describe('where the data is, on a Supabase project (EB6.5)', () => {
  beforeEach(() => {
    server.use(
      http.get('*/api/v1/projects/:projectId/backend', () =>
        HttpResponse.json({
          ...NO_BACKEND,
          available: true,
          backend: {
            kind: 'supabase',
            ref: REF,
            name: 'Pool Pros',
            region: null,
            regionLabel: null,
            organizationName: null,
            status: 'ready',
            freePlan: true,
            dashboardUrl: DASHBOARD,
            sharedWith: [],
            lastCheckedAt: AT,
            problem: null,
            connectedAt: AT,
          },
        }),
      ),
    );
  });

  const project = buildProject({ capabilities: [] });
  function show(element: ReactElement) {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(queryKeys.project(project.id), project);
    renderWithProviders(
      <Routes>
        <Route path="/projects/:projectId/here" element={element} />
        <Route path="/projects/:projectId/users" element={<p>The Users page</p>} />
      </Routes>,
      { route: `/projects/${project.id}/here`, queryClient },
    );
  }

  it('sends the owner to Supabase for accounts and files, with nothing to turn on', async () => {
    show(<UsersPage />);
    expect(await screen.findByText('Accounts are on your Supabase')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Supabase' })).toHaveAttribute(
      'href',
      `${DASHBOARD}/auth/users`,
    );
    expect(screen.queryByRole('button', { name: /Turn on/ })).not.toBeInTheDocument();
  });

  it('says the same for files', async () => {
    show(<FilesPage />);
    expect(await screen.findByText('Files are on your Supabase')).toBeVisible();
  });

  it('says what the Database page still holds, and where the rest is', async () => {
    show(<DatabasePage />);
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Here are only the lists you edit yourself');
    expect(within(note).getByRole('link', { name: 'your Supabase' })).toHaveAttribute(
      'href',
      `${DASHBOARD}/editor`,
    );
  });

  it('links there from the data download', async () => {
    server.use(
      http.get('*/api/v1/projects/:projectId/data-export', () => HttpResponse.json({ items: [] })),
    );
    show(<DataExportSettings projectId={project.id} />);
    expect(await screen.findByRole('link', { name: 'Open Supabase' })).toHaveAttribute(
      'href',
      DASHBOARD,
    );
    expect(await screen.findByText(/your own lists show up/)).toBeVisible();
  });

  it('opens the page instead of offering to turn accounts on', async () => {
    show(<CapabilityPalette open onOpenChange={() => {}} />);
    const [users] = await screen.findAllByRole('button', { name: /On your Supabase/ });
    await userEvent.click(users!);
    expect(await screen.findByText('The Users page')).toBeVisible();
  });
});
