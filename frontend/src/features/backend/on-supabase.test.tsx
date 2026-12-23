import { screen, waitFor, within } from '@testing-library/react';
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

/** The account's answers with our own backend off. */
const serve = (canConnect: boolean) =>
  server.use(
    http.get('*/api/v1/projects/:projectId/capabilities', () =>
      HttpResponse.json({
        enabled: ['leads'],
        available: ['leads', 'analytics', 'seo', 'secrets'],
      }),
    ),
    http.get('*/api/v1/projects/:projectId/backend', () =>
      HttpResponse.json({ ...NO_BACKEND, available: canConnect, canManage: canConnect }),
    ),
  );

/** EB8: our own database, sign-in and files switched off, on a project that never used them. */
describe('without our own backend (EB8)', () => {
  const project = buildProject({ capabilities: ['leads'] });
  const show = (element: ReactElement) => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(queryKeys.project(project.id), project);
    renderWithProviders(
      <Routes>
        <Route path="/projects/:projectId/here" element={element} />
        <Route
          path="/projects/:projectId/integrations/supabase"
          element={<p>The Supabase page</p>}
        />
      </Routes>,
      { route: `/projects/${project.id}/here`, queryClient },
    );
  };
  it('isn’t in the picker, which says where it is when searched for (EB6.7)', async () => {
    serve(true);
    show(<CapabilityPalette open onOpenChange={() => {}} />);
    const search = await screen.findByRole('textbox', { name: 'Search capabilities' });
    expect(await screen.findByRole('button', { name: /^Secrets/ })).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /^(Database|Users|File storage|Supabase)/ }),
      ).toBeNull(),
    );
    expect(screen.queryByRole('link', { name: 'Supabase page' })).toBeNull();
    await userEvent.type(search, 'login');
    await userEvent.click(await screen.findByRole('link', { name: 'Supabase page' }));
    expect(await screen.findByText('The Supabase page')).toBeVisible();
  });

  it('leaves them out where Supabase can’t be connected either', async () => {
    serve(false);
    show(<CapabilityPalette open onOpenChange={() => {}} />);
    expect(await screen.findByRole('button', { name: /^Secrets/ })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Database/ })).toBeNull());
    await userEvent.type(screen.getByRole('textbox', { name: 'Search capabilities' }), 'database');
    expect(await screen.findByText(/Nothing matches/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Supabase page' })).toBeNull();
  });

  it('offers our own database when that is on, and finds Supabase by name (EB6.7)', async () => {
    server.use(
      http.get('*/api/v1/projects/:projectId/capabilities', () =>
        HttpResponse.json({
          enabled: ['leads'],
          available: ['leads', 'database', 'users', 'files', 'secrets'],
        }),
      ),
      http.get('*/api/v1/projects/:projectId/backend', () =>
        HttpResponse.json({ ...NO_BACKEND, available: true, canManage: true }),
      ),
    );
    show(<CapabilityPalette open onOpenChange={() => {}} />);
    expect(await screen.findByRole('button', { name: /^Database/ })).toBeVisible();
    await userEvent.type(screen.getByRole('textbox', { name: 'Search capabilities' }), 'supabase');
    await userEvent.click(await screen.findByRole('link', { name: 'Supabase page' }));
    expect(await screen.findByText('The Supabase page')).toBeVisible();
  });

  it('points an old link to the Supabase page, with nothing to turn on', async () => {
    serve(true);
    show(<DatabasePage />);
    expect(await screen.findByText('Database comes with Supabase')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Turn on/ })).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: 'Connect Supabase' }));
    expect(await screen.findByText('The Supabase page')).toBeVisible();
  });
});
