import type { AppCollectionSummary, AppOverview, OwnerRecord } from '@repo/shared/app';
import { fireEvent, screen, within, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { appKeys, recordsQuery } from '@/features/app/api';
import { queryKeys } from '@/lib/api/query-keys';
import { apiUrl, buildProject } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './database';

function collection(
  name: string,
  label: string,
  fields: AppCollectionSummary['fields'] = { name: { type: 'text' } },
): AppCollectionSummary {
  return {
    name,
    kind: 'content',
    label,
    titleField: 'name',
    fields,
    pagePath: null,
    count: 1,
    samples: 0,
  };
}

/** `open`: start on that table's page instead of the overview. */
function setup(collections: AppCollectionSummary[], records?: OwnerRecord[], open?: string) {
  // Published: the panel opens on Live data, which these tests seed (a draft opens on Preview).
  const project = buildProject({
    status: 'PUBLISHED',
    capabilities: [
      'database',
      ...(collections.some((c) => c.name === 'products') ? (['store'] as const) : []),
    ],
  });
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  const overview: AppOverview = {
    hasApp: true,
    collections,
    currency: 'USD',
    accessReport: null,
    refreshFailedAt: null,
  };
  queryClient.setQueryData(appKeys.overview(project.id), overview);
  for (const table of collections) {
    const record: OwnerRecord = {
      id: `${table.name}-1`,
      name: `${table.label} row`,
      position: 0,
      sample: false,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      price: 1299,
      active: true,
    };
    const all = records ?? [record];
    queryClient.setQueryData(appKeys.records(project.id, table.name, ''), {
      records: all,
      total: all.length,
    });
    queryClient.setQueryData(
      recordsQuery(project.id, table.name, '', { limit: 10, offset: 0 }).queryKey,
      { records: all.slice(0, 10), total: all.length },
    );
  }
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/database" element={<Component />} />
      <Route path="/projects/:projectId/database/:collection" element={<Component />} />
    </Routes>,
    { route: `/projects/${project.id}/database${open ? `/${open}` : ''}`, queryClient },
  );
}

describe('database table navigation', () => {
  it('opens a table from the overview and shows every visible schema column', () => {
    setup([
      collection('team', 'Team', {
        name: { type: 'text', label: 'Name' },
        role: { type: 'text', label: 'Role' },
        email: { type: 'text', label: 'Email' },
        phone: { type: 'text', label: 'Phone' },
        location: { type: 'text', label: 'Location' },
        bio: { type: 'text', label: 'Bio' },
        internal: { type: 'text', label: 'Internal', hidden: true },
      }),
    ]);
    fireEvent.click(screen.getByRole('link', { name: /Team/ }));
    const table = screen.getByRole('table', { name: 'Team' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['#', 'Name', 'Role', 'Email', 'Phone', 'Location', 'Bio']);
    expect(within(table).getByRole('rowheader')).toHaveTextContent('1');
    expect(within(table).getByRole('button', { name: 'Team row' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Database' })).toBeInTheDocument();
  });

  it('goes back from a table to the overview', () => {
    setup([collection('team', 'Team'), collection('events', 'Events')]);
    fireEvent.click(screen.getByRole('link', { name: /Events/ }));
    expect(screen.getByRole('table', { name: 'Events' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Team' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Database' }));
    expect(screen.getByRole('list', { name: 'Tables' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it("lists the store's tables here, each table with its own Add row", () => {
    setup([
      collection('products', 'Products'),
      collection('variants', 'Variants'),
      collection('categories', 'Categories'),
    ]);
    const list = screen.getByRole('list', { name: 'Tables' });
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Products1 row', 'Variants1 row', 'Categories1 row']);
    // Database is generic: no shortcuts to other screens, no sample clean-up, just rows.
    fireEvent.click(within(list).getByRole('link', { name: /Variants/ }));
    expect(screen.getByRole('button', { name: 'Add row' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open in Store' })).not.toBeInTheDocument();
  });
  it('paginates past 200 rows, keeps row numbers accurate, and changes page size', async () => {
    const records = Array.from({ length: 235 }, (_, index): OwnerRecord => ({
      id: `row-${index}`,
      name: `Person ${index + 1}`,
      position: index,
      sample: false,
      createdAt: '',
      updatedAt: '',
    }));
    const requests: { offset: number; limit: number; search: string }[] = [];
    server.use(
      http.get(apiUrl('/projects/project-1/app/records/team'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        const offset = Number(params.get('offset'));
        const limit = Number(params.get('limit'));
        const search = params.get('search') ?? '';
        requests.push({ offset, limit, search });
        const filtered = records.filter((record) => String(record.name).includes(search));
        return HttpResponse.json({
          records: filtered.slice(offset, offset + limit),
          total: filtered.length,
        });
      }),
    );
    setup([collection('team', 'Team')], records, 'team');
    expect(screen.getByRole('status')).toHaveTextContent('1–10 of 235 rows');
    fireEvent.click(screen.getByRole('button', { name: 'Last page' }));
    await screen.findByRole('button', { name: 'Person 235' });
    expect(screen.getByRole('status')).toHaveTextContent('231–235 of 235 rows');
    expect(requests).toContainEqual({ offset: 230, limit: 10, search: '' });
    expect(within(screen.getByRole('table')).getAllByRole('rowheader')[0]).toHaveTextContent('231');
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Rows per page' }), {
      target: { value: '25' },
    });
    await screen.findByRole('button', { name: 'Person 25' });
    expect(screen.getByRole('status')).toHaveTextContent('1–25 of 235 rows');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByRole('button', { name: 'Person 26' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search team' }), {
      target: { value: 'Person 235' },
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1–1 of 1 row'));
    expect(requests.at(-1)).toEqual({ offset: 0, limit: 25, search: 'Person 235' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search team' }), {
      target: { value: '' },
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1–25 of 235 rows'));
  });
});
