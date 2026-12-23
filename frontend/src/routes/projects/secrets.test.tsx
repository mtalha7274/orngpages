import { type AppOverview, type ProjectSecret, SECRET_SHARED_ERROR } from '@repo/shared/app';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { appKeys, secretsKey } from '@/features/app/api';
import { queryKeys } from '@/lib/api/query-keys';
import { buildProject } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './secrets';

function setup(query = '') {
  const project = buildProject({ capabilities: ['database', 'secrets'] });
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  const overview: AppOverview = {
    hasApp: true,
    currency: 'USD',
    accessReport: null,
    refreshFailedAt: null,
    collections: [
      {
        name: 'products',
        kind: 'content',
        label: 'Products',
        titleField: 'name',
        fields: { name: { type: 'text' } },
        pagePath: null,
        count: 0,
        samples: 0,
      },
    ],
  };
  queryClient.setQueryData(appKeys.overview(project.id), overview);
  const secrets: ProjectSecret[] = [
    {
      name: 'EMAIL_API_KEY',
      label: 'Email',
      group: 'Email',
      description: null,
      hint: '••••a4b2',
      managed: false,
      updatedAt: project.updatedAt,
    },
    {
      name: 'NEWSLETTER_API_KEY',
      label: 'Newsletter',
      group: 'Newsletter',
      description: null,
      hint: '••••x7k9',
      managed: false,
      updatedAt: project.updatedAt,
    },
  ];
  queryClient.setQueryData(secretsKey(project.id), secrets);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/secrets" element={<Component />} />
    </Routes>,
    { route: `/projects/${project.id}/secrets${query}`, queryClient },
  );
  return { project, queryClient, secrets, overview };
}

describe('secret view state', () => {
  it('lists secrets by group and opens one to edit', async () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Email' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Newsletter' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit EMAIL_API_KEY' }));
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('drops a group when its last secret goes', async () => {
    const { project, queryClient, secrets } = setup();
    act(() => {
      queryClient.setQueryData(secretsKey(project.id), [secrets[1]]);
    });
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Email' })).not.toBeInTheDocument(),
    );
    expect(screen.getByText('NEWSLETTER_API_KEY')).toBeInTheDocument();
    expect(screen.queryByText('No secrets match')).not.toBeInTheDocument();
  });

  it('a products list no longer means a Stripe connection; kept Stripe keys still show (SX2)', async () => {
    const { project, queryClient, secrets } = setup();
    expect(screen.queryByRole('button', { name: /Stripe/ })).not.toBeInTheDocument();
    act(() => {
      queryClient.setQueryData(secretsKey(project.id), [
        ...secrets,
        {
          name: 'STRIPE_SECRET_KEY',
          label: 'Secret key',
          group: 'Stripe',
          description: null,
          hint: '••••9f2c',
          managed: true,
          updatedAt: project.updatedAt,
        },
      ]);
    });
    fireEvent.click(await screen.findByRole('button', { name: /Stripe/ }));
    expect(screen.getByText('Secret key')).toBeInTheDocument();
    expect(screen.queryByText(/Card payments go straight/)).not.toBeInTheDocument();
  });

  it('a step on the Supabase page opens the key it asks for; one shared with another project asks first (EB4.5)', async () => {
    const sent: unknown[] = [];
    server.use(
      http.put('*/api/v1/projects/:projectId/app/secrets/:name', async ({ request, params }) => {
        const body = (await request.json()) as { replaceShared?: boolean };
        sent.push({ name: params.name, ...body });
        return body.replaceShared
          ? HttpResponse.json({ hint: '••••oken', backend: 'sent' })
          : HttpResponse.json(
              {
                error: { code: SECRET_SHARED_ERROR, message: 'Shop uses this key too.' },
              },
              { status: 409 },
            );
      }),
    );
    setup('?add=TWILIO_TOKEN');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue('TWILIO_TOKEN')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Value'), { target: { value: 'my-token' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Shop uses this key too.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toMatchObject([
      { name: 'TWILIO_TOKEN', value: 'my-token' },
      { name: 'TWILIO_TOKEN', value: 'my-token', replaceShared: true },
    ]);
  });
});
