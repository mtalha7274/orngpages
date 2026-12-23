import type {
  BackendChange,
  BackendOverviewDto,
  ConnectedBackend,
  ProjectBackendState,
} from '@repo/shared/backend';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { queryKeys } from '@/lib/api/query-keys';
import { Component as ConnectPage } from '@/routes/connect-supabase';
import { deferred } from '@/test/deferred';
import { buildProject, testSession } from '@/test/fixtures';
import { NO_BACKEND } from '@/test/msw/handlers/backend';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './integrations-supabase';

const AT = '2026-12-21T10:00:00.000Z';
const REF = 'abcdefghijklmnopqrst';
const CONNECTION = '7c0d2f0e-3a55-4a3e-9a55-6a4f6d1b2c01';
const CHANGE = '7c0d2f0e-3a55-4a3e-9a55-6a4f6d1b2c02';
const STEP = '7c0d2f0e-3a55-4a3e-9a55-6a4f6d1b2c03';

const connected: ConnectedBackend = {
  kind: 'supabase',
  ref: REF,
  name: 'Pool Pros',
  region: 'eu-central-1',
  regionLabel: 'Frankfurt, Germany',
  organizationName: 'Pool Pros Ltd',
  status: 'ready',
  freePlan: true,
  dashboardUrl: `https://supabase.com/dashboard/project/${REF}`,
  sharedWith: [],
  lastCheckedAt: AT,
  problem: null,
  connectedAt: AT,
};
const available: ProjectBackendState = { ...NO_BACKEND, available: true };

const overview: BackendOverviewDto = {
  now: {
    access: [{ table: 'bookings', read: 'own', add: 'signed-in', change: 'own', remove: 'nobody' }],
    problems: ['The view all_bookings skips the access rules of the tables behind it.'],
    functions: [
      {
        name: 'send-reminder',
        access: 'schedule',
        schedule: '0 18 * * *',
        state: 'changed',
        deployedAt: AT,
      },
    ],
    signIn: {
      email: true,
      google: false,
      newAccounts: 'open',
      methods: ['email-link'],
      emails: 'us',
    },
    accounts: 3,
  },
  steps: [
    {
      id: STEP,
      key: 'twilio-key',
      title: 'Add your Twilio key',
      steps: ['Open Twilio and copy the token'],
      values: [{ label: 'Webhook address', value: 'https://example.com/hook' }],
      url: 'https://console.twilio.com/',
      secretName: 'TWILIO_TOKEN',
      clientName: 'Claude',
      doneAt: null,
    },
  ],
};

const waiting: BackendChange = {
  id: CHANGE,
  kind: 'migration',
  name: 'drop_old',
  summary: 'Delete the table old_bookings',
  status: 'waiting',
  risks: ['It deletes 134 rows for good.'],
  asked: true,
  sha256: 'a'.repeat(64),
  sql: 'drop table public.old_bookings;',
  code: null,
  clientName: 'Claude',
  createdAt: AT,
  expiresAt: AT,
  appliedAt: null,
  error: null,
};

/** Serves these, and records what the page sends. */
function serve(state: ProjectBackendState, changes: BackendChange[] = []) {
  const sent: { path: string; body: unknown }[] = [];
  const now = { state };
  const record = async (request: Request) => {
    const text = await request.text();
    sent.push({
      path: new URL(request.url).pathname.replace(/^.*\/backend/, '') || '/',
      body: text ? JSON.parse(text) : null,
    });
  };
  const api = '*/api/v1/projects/:projectId/backend';
  server.use(
    http.get(api, () => HttpResponse.json(now.state)),
    http.get(`${api}/overview`, () => HttpResponse.json(overview)),
    http.get(`${api}/changes`, () => HttpResponse.json({ changes })),
    http.get(`${api}/options`, () =>
      HttpResponse.json({
        connectionId: CONNECTION,
        organizationName: 'Pool Pros Ltd',
        freePlan: true,
        regions: [
          { id: 'group:emea', label: 'Europe, Middle East and Africa', recommended: true },
          { id: 'group:americas', label: 'Americas', recommended: false },
        ],
        projects: [
          { ref: REF, name: 'Old app', regionLabel: 'Ireland', paused: false, usedBy: ['Shop'] },
        ],
      }),
    ),
    http.post(`${api}/changes/:id/answer`, async ({ request }) => {
      await record(request);
      return HttpResponse.json({ ...waiting, status: 'applied', appliedAt: AT });
    }),
    http.post(`${api}/steps/:id`, async ({ request }) => {
      await record(request);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${api}/wake`, async ({ request }) => {
      await record(request);
      now.state = { ...now.state, backend: { ...connected, status: 'starting' } };
      return HttpResponse.json(now.state);
    }),
    http.post(api, async ({ request }) => {
      await record(request);
      now.state = { ...now.state, backend: { ...connected, status: 'starting' } };
      return HttpResponse.json(now.state);
    }),
    http.delete(api, async ({ request }) => {
      await record(request);
      now.state = available;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return sent;
}

const open = () => openWith().project;

function openWith() {
  const project = buildProject();
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/integrations/supabase" element={<Component />} />
      <Route path="/connect/supabase" element={<ConnectPage />} />
    </Routes>,
    { route: `/projects/${project.id}/integrations/supabase`, queryClient, session: testSession },
  );
  return { project, queryClient };
}

/** EXTERNAL-BACKEND-PLAN EB6.1: the Supabase page in every state. */
describe('the Supabase page', () => {
  it('offers to connect, with what it costs and who approves it', async () => {
    serve(available);
    open();
    expect(await screen.findByRole('button', { name: 'Connect Supabase' })).toBeInTheDocument();
    expect(screen.getByText(/pauses a free project after a quiet week/)).toBeInTheDocument();
    expect(
      screen.getByText(/owner or administrator of your Supabase organization/),
    ).toBeInTheDocument();
  });

  it('says why a project can’t use it, and that only the owner can', async () => {
    serve({ ...available, blocked: 'This project has a store, which keeps its own data.' });
    open();
    expect(await screen.findByText(/has a store, which keeps its own data/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Supabase' })).not.toBeInTheDocument();
  });

  it('makes a new Supabase project, or takes one with a warning when another project uses it', async () => {
    const sent = serve({
      ...available,
      connections: [
        {
          id: CONNECTION,
          organizationName: 'Pool Pros Ltd',
          organizationSlug: 'pool-pros',
          status: 'ok',
        },
      ],
    });
    const project = open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Use an existing one' }));
    expect(screen.getByText(/Shop already uses it/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'New project' }));
    expect(screen.getByLabelText('Name')).toHaveValue(project.name);
    expect(screen.getByText(/can’t be changed later/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create it' }));
    expect(await screen.findByText('Setting up Pool Pros')).toBeInTheDocument();
    expect(sent).toEqual([
      {
        path: '/',
        body: expect.objectContaining({
          mode: 'new',
          connectionId: CONNECTION,
          name: project.name,
        }),
      },
    ]);
  });

  it('draws the sections at the size they had, then only changes what changed (EB6.14)', async () => {
    serve({ ...available, backend: connected });
    const answers = [overview, { ...overview, now: null }];
    const held = deferred();
    server.use(
      http.get('*/api/v1/projects/:projectId/backend/overview', async () => {
        await held.promise;
        return HttpResponse.json(answers.shift() ?? overview);
      }),
    );
    const { project, queryClient } = openWith();
    expect(await screen.findByRole('heading', { name: 'Who can see what' })).toBeInTheDocument();
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(screen.queryByText('Add your Twilio key')).not.toBeInTheDocument();
    held.resolve();
    expect(await screen.findByText('Add your Twilio key')).toBeInTheDocument();
    expect(screen.queryByText('Loading')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(`backend-shape:${project.id}`)!)).toMatchObject({
      tables: [3],
      functions: 1,
    });

    // Supabase doesn't answer the next look: what's there stays, and it says so.
    await queryClient.invalidateQueries();
    expect(await screen.findByText(/so this may be out of date/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Who can see what' })).toBeInTheDocument();
    expect(screen.queryByText('Loading')).not.toBeInTheDocument();
  });

  it('shows what waits, what needs the owner, who can see what, functions and sign-in', async () => {
    serve({ ...available, backend: connected }, [waiting]);
    open();
    expect(await screen.findByText('Delete the table old_bookings')).toBeInTheDocument();
    expect(screen.getByText('It deletes 134 rows for good.')).toBeInTheDocument();
    expect(await screen.findByText('Add your Twilio key')).toBeInTheDocument();
    expect(screen.getByText('bookings')).toBeInTheDocument();
    expect(screen.getByText('Every signed-in visitor')).toBeInTheDocument();
    expect(screen.getByText(/Every day at 18:00 UTC/)).toBeInTheDocument();
    expect(screen.getByText('Changed since')).toBeInTheDocument();
    expect(screen.getByText('An emailed link')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in Supabase/ })).toHaveAttribute(
      'href',
      connected.dashboardUrl,
    );
  });

  it('says what a change that ran by itself can do (EB6.11)', async () => {
    const risk = 'The function charge can use your key STRIPE_SECRET_KEY.';
    const ran = {
      ...waiting,
      status: 'applied' as const,
      asked: false,
      risks: [risk],
      appliedAt: AT,
    };
    serve({ ...available, backend: connected }, [
      ran,
      { ...ran, id: STEP, asked: true, risks: ['You were asked about this.'] },
    ]);
    open();
    expect(await screen.findByText(risk)).toBeInTheDocument();
    expect(screen.queryByText('You were asked about this.')).not.toBeInTheDocument();
  });

  it('answers for exactly what was shown', async () => {
    const sent = serve({ ...available, backend: connected }, [waiting]);
    open();
    const user = userEvent.setup();
    const see = await screen.findByRole('button', { name: 'See exactly what runs' });
    await user.click(see);
    expect(see).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('drop table public.old_bookings;')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, change it' }));
    await waitFor(() =>
      expect(sent).toEqual([
        { path: `/changes/${CHANGE}/answer`, body: { approve: true, sha256: waiting.sha256 } },
      ]),
    );
  });

  it('a step that asks for a key leads to the Secrets page; others are ticked off', async () => {
    serve({ ...available, backend: connected });
    const project = open();
    const user = userEvent.setup();
    const step = await screen.findByRole('checkbox', { name: 'Add your Twilio key' });
    expect(step).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Add your Twilio key' }));
    expect(screen.getByRole('link', { name: 'Add TWILIO_TOKEN' })).toHaveAttribute(
      'href',
      `/projects/${project.id}/secrets?add=TWILIO_TOKEN`,
    );
    expect(screen.getByText('https://example.com/hook')).toBeInTheDocument();
  });

  it('wakes a paused project', async () => {
    const sent = serve({ ...available, backend: { ...connected, status: 'paused' } });
    open();
    expect(await screen.findByText(/data is safe/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Wake it up' }));
    expect(await screen.findByText('Setting up Pool Pros')).toBeInTheDocument();
    expect(sent).toEqual([{ path: '/wake', body: null }]);
  });

  it.each([
    ['revoked', 'Reconnect'],
    ['unreachable', 'Try again'],
    ['gone', 'Choose another'],
    ['failed', 'Choose another'],
  ] as const)('has one thing to do when it’s %s', async (status, action) => {
    serve({ ...available, backend: { ...connected, status } });
    open();
    expect(await screen.findByRole('button', { name: action })).toBeInTheDocument();
  });

  it('shows a member how it is, without the owner’s buttons', async () => {
    serve({ ...available, canManage: false, backend: connected }, [waiting]);
    open();
    expect(await screen.findByText(/Only the project’s owner can answer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open in Supabase/ })).not.toBeInTheDocument();
  });

  it('disconnects after saying what stays', async () => {
    const sent = serve({ ...available, backend: connected });
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/everything in it stay as they are/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('button', { name: 'Connect Supabase' })).toBeInTheDocument();
    expect(sent).toEqual([{ path: '/', body: null }]);
  });
});

const visitConnectPage = (route: string) => {
  const project = buildProject();
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  renderWithProviders(
    <Routes>
      <Route path="/connect/supabase" element={<ConnectPage />} />
    </Routes>,
    { route, queryClient, session: testSession },
  );
  return project;
};

/** EB5.1: where the owner's AI sends them. */
describe('the page an AI links to', () => {
  it('ends with the words to tell the AI', async () => {
    serve({ ...available, backend: connected });
    visitConnectPage(`/connect/supabase?project=${buildProject().id}`);
    expect(await screen.findByText('Your backend is ready')).toBeInTheDocument();
    expect(screen.getByText('My backend is connected.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('leaves the rest to the AI once the account is approved, or to an owner who wants to choose (EB6.12)', async () => {
    const connection = {
      id: CONNECTION,
      organizationName: 'Pool Pros Ltd',
      organizationSlug: 'pool-pros',
      status: 'ok' as const,
    };
    serve({ ...available, connections: [connection] });
    visitConnectPage(`/connect/supabase?project=${buildProject().id}`);
    expect(await screen.findByText('Supabase is connected')).toBeInTheDocument();
    expect(screen.getByText(/Set up the backend/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Choose the Supabase project/ }));
    expect(await screen.findByRole('button', { name: 'Create it' })).toBeInTheDocument();
  });

  it('connects nothing for someone who isn’t the owner', async () => {
    serve({ ...available, canManage: false });
    visitConnectPage(`/connect/supabase?project=${buildProject().id}`);
    expect(await screen.findByText('This is for the project’s owner')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Supabase' })).not.toBeInTheDocument();
  });

  it('says so when someone else’s link opens', async () => {
    server.use(
      http.get('*/api/v1/projects/:projectId', () =>
        HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'No.' } }, { status: 404 }),
      ),
    );
    visitConnectPage('/connect/supabase?project=someone-elses');
    expect(await screen.findByText('This is for the project’s owner')).toBeInTheDocument();
  });

  it('asks for the link again when it’s broken', async () => {
    visitConnectPage('/connect/supabase');
    expect(await screen.findByText('This link isn’t complete')).toBeInTheDocument();
  });
});
