import type { BackendAskData } from '@repo/shared/agent';
import type { BackendChange, ProjectBackendState } from '@repo/shared/backend';
import type { Project } from '@repo/shared';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/lib/api/query-keys';
import { buildProject } from '@/test/fixtures';
import { NO_BACKEND } from '@/test/msw/handlers/backend';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { ChatBackendAsk } from './ChatBackendAsk';

const APPROVED: ProjectBackendState['connections'] = [
  {
    id: '019e0000-0000-7000-8000-000000000001',
    organizationName: 'Pool Pros',
    organizationSlug: 'pool',
    status: 'ok',
  },
];
const CHANGE: BackendChange = {
  id: '019e0000-0000-7000-8000-0000000000aa',
  kind: 'migration',
  name: 'drop_old_bookings',
  summary: 'Delete the old bookings',
  status: 'waiting',
  risks: ['Deletes 12 rows from bookings.'],
  asked: true,
  sha256: 'a'.repeat(64),
  sql: 'delete from public.bookings;',
  code: null,
  clientName: 'AI chat',
  createdAt: '2026-12-25T10:00:00.000Z',
  expiresAt: '2026-12-26T10:00:00.000Z',
  appliedAt: null,
  error: null,
};

const CONNECT: BackendAskData = { kind: 'connect' };
const ASK: BackendAskData = { kind: 'change', changeId: CHANGE.id, title: CHANGE.summary };

function serve(state: Partial<ProjectBackendState>, changes: BackendChange[] = []) {
  server.use(
    http.get('*/api/v1/projects/:projectId/backend', () =>
      HttpResponse.json({ ...NO_BACKEND, available: true, ...state }),
    ),
    http.get('*/api/v1/projects/:projectId/backend/changes', () => HttpResponse.json({ changes })),
  );
}

function show(data: BackendAskData, access?: Project['access'], old = false) {
  const project = buildProject(access ? { access } : {});
  const onSend = vi.fn<(text: string, optionId?: string) => void>();
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(queryKeys.project(project.id), project);
  renderWithProviders(
    <Routes>
      <Route
        path="/projects/:projectId/builder"
        element={<ChatBackendAsk data={data} onSend={old ? undefined : onSend} />}
      />
    </Routes>,
    { route: `/projects/${project.id}/builder`, queryClient },
  );
  return onSend;
}

const MEMBER = {
  rights: ['view', 'code', 'chat'],
  ownerName: 'Ana',
} as unknown as Project['access'];

/** EXTERNAL-BACKEND-PLAN EB9.3. */
describe('the owner’s part, in the chat', () => {
  it('asks to connect Supabase, or to go on without it', async () => {
    serve({});
    const onSend = show(CONNECT);
    expect(await screen.findByText('Connect your own Supabase')).toBeVisible();
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Connect Supabase' })).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onSend).toHaveBeenCalledWith(expect.stringMatching(/^Not now/));
  });

  it('goes on with one tap once it’s connected', async () => {
    serve({ connections: APPROVED });
    const onSend = show(CONNECT);
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(onSend).toHaveBeenCalledWith('Supabase is connected. Carry on.', 'backend-connected');
  });

  it('asks again when the approval ended', async () => {
    serve({
      connections: [{ ...APPROVED[0]!, status: 'revoked' }],
      backend: { status: 'revoked', name: 'Pool Pros' } as ProjectBackendState['backend'],
    });
    show(CONNECT);
    expect(await screen.findByRole('button', { name: 'Connect Supabase' })).toBeVisible();
  });

  it('tells a member who can connect it', async () => {
    serve({ canManage: false });
    show(CONNECT, MEMBER);
    expect(await screen.findByText(/Only Ana can connect it/)).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no buttons once the conversation went on', async () => {
    serve({ connections: APPROVED });
    show(CONNECT, undefined, true);
    expect(await screen.findByText('Supabase is connected')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a waiting change with the exact SQL, and sends the answer for exactly that', async () => {
    serve({ connections: APPROVED }, [CHANGE]);
    let sent: unknown;
    server.use(
      http.post('*/api/v1/projects/:projectId/backend/changes/:id/answer', async ({ request }) => {
        sent = await request.json();
        serve({ connections: APPROVED }, [{ ...CHANGE, status: 'applied' }]);
        return HttpResponse.json({ ...CHANGE, status: 'applied' });
      }),
    );
    show(ASK, undefined, true);
    expect(await screen.findByText('Deletes 12 rows from bookings.')).toBeVisible();
    expect(screen.getByText('delete from public.bookings;')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, change it' }));
    await vi.waitFor(() => expect(sent).toEqual({ approve: true, sha256: CHANGE.sha256 }));
    expect((await screen.findAllByText('Done'))[0]).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Yes, change it' })).not.toBeInTheDocument();
  });

  it('lets only the owner answer a change', async () => {
    serve({ canManage: false }, [CHANGE]);
    show(ASK, MEMBER);
    expect(await screen.findByText('Only the project’s owner can answer.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Yes, change it' })).not.toBeInTheDocument();
  });
});
