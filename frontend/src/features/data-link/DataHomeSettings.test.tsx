import type { DataHomeDto } from '@repo/shared/app';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiUrl } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { DataHomeNote } from './DataHomeNote';
import { DataHomeSettings, linkedSummary } from './DataHomeSettings';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const HOME = { id: '22222222-2222-4222-8222-222222222222', name: 'Pool Pros' };
const own: DataHomeDto = {
  home: null,
  linked: [],
  candidates: [HOME],
  blocked: null,
  offered: true,
};
const linked: DataHomeDto = {
  home: HOME,
  linked: [],
  candidates: [],
  blocked: null,
  offered: true,
};

function serve(states: DataHomeDto[]) {
  let current = 0;
  server.use(
    http.get(apiUrl(`/projects/${PROJECT}/data-home`), () =>
      HttpResponse.json(states[Math.min(current, states.length - 1)]),
    ),
  );
  return () => {
    current += 1;
  };
}

describe('Settings, Data (SHARED-DATA-PLAN SD6)', () => {
  it("links to another project's data after a confirm, and says what changed", async () => {
    const next = serve([own, linked]);
    let body: unknown;
    server.use(
      http.put(apiUrl(`/projects/${PROJECT}/data-home`), async ({ request }) => {
        body = await request.json();
        next();
        return HttpResponse.json({ ...linked, replaced: [], hiddenRecords: 3 });
      }),
    );
    renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    const select = await screen.findByRole('combobox', { name: 'Project whose data to use' });
    const use = screen.getByRole('button', { name: "Use this project's data" });
    expect(use).toBeDisabled();
    fireEvent.change(select, { target: { value: HOME.id } });
    fireEvent.click(use);
    const dialog = await screen.findByRole('dialog', { name: 'Use the data of Pool Pros?' });
    expect(dialog).toHaveTextContent('visitor accounts');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use its data' }));
    await waitFor(() => expect(body).toEqual({ homeId: HOME.id }));
    expect(await screen.findByText(/Uses the data of/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      "Its own 3 records are kept, hidden while it uses Pool Pros's data.",
    );
  });

  it('is gone while our own database is off, but a link made before can still be ended', async () => {
    serve([{ ...own, offered: false }]);
    const { queryClient } = renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole('heading', { name: 'Data' })).toBeNull();

    cleanup();
    serve([{ ...linked, offered: false }]);
    renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    expect(await screen.findByRole('button', { name: 'Use its own data' })).toBeInTheDocument();
  });

  it('shows who uses its data, and offers no new link, with our own database off', async () => {
    serve([{ ...own, linked: [HOME], offered: false }]);
    renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    expect(await screen.findByText('Used by')).toBeInTheDocument();
    expect(screen.queryByText("Use another project's data")).toBeNull();
  });

  it("shows the server's reason when linking is refused", async () => {
    serve([own]);
    server.use(
      http.put(apiUrl(`/projects/${PROJECT}/data-home`), () =>
        HttpResponse.json(
          { error: { code: 'CONFLICT', message: "Pool Pros uses another project's data itself." } },
          { status: 409 },
        ),
      ),
    );
    renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: HOME.id } });
    fireEvent.click(screen.getByRole('button', { name: "Use this project's data" }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Use its data' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/another project's data itself/);
  });

  it('goes back to its own data after a confirm', async () => {
    const next = serve([linked, { ...own, candidates: [HOME] }]);
    let deleted = false;
    server.use(
      http.delete(apiUrl(`/projects/${PROJECT}/data-home`), () => {
        deleted = true;
        next();
        return HttpResponse.json(own);
      }),
    );
    renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    expect(await screen.findByRole('link', { name: 'Pool Pros' })).toHaveAttribute(
      'href',
      `/projects/${HOME.id}/settings#data`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use its own data' }));
    const dialog = await screen.findByRole('dialog', { name: "Use this project's own data?" });
    expect(dialog).toHaveTextContent('any records it had before come back');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use its own data' }));
    await waitFor(() => expect(deleted).toBe(true));
    expect(await screen.findByRole('combobox')).toBeInTheDocument();
  });

  it('says why a project keeps its own data, and lists who uses it', async () => {
    serve([
      {
        home: null,
        linked: [{ id: HOME.id, name: 'Staff dashboard' }],
        candidates: [],
        offered: true,
        blocked: "Other projects use this project's data, so it keeps its own.",
      },
    ]);
    renderWithProviders(<DataHomeSettings projectId={PROJECT} />);
    expect(await screen.findByText(/so it keeps its own/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Staff dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('sums up a link in plain words', () => {
    expect(linkedSummary({ ...linked, replaced: [], hiddenRecords: 0 }, 'Pool Pros')).toBe(
      'Now uses the data of Pool Pros.',
    );
    expect(
      linkedSummary({ ...linked, replaced: ['app/schema.json'], hiddenRecords: 1 }, 'Pool Pros'),
    ).toBe(
      "Now uses the data of Pool Pros. Its own 1 record is kept, hidden while it uses Pool Pros's data. Its own data setup was replaced (it's in the history).",
    );
  });
});

describe('the linked-data note (SD6)', () => {
  it("names the home on a linked project's Database and Users", async () => {
    serve([linked]);
    renderWithProviders(<DataHomeNote projectId={PROJECT} kind="records" />);
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent(
      "These are Pool Pros's records: this project uses its data. Changes here change them there too.",
    );
    expect(within(note).getByRole('link', { name: 'Pool Pros' })).toHaveAttribute(
      'href',
      `/projects/${HOME.id}/database`,
    );
  });

  it('shows nothing for a project that uses its own data', async () => {
    serve([own]);
    renderWithProviders(<DataHomeNote projectId={PROJECT} kind="accounts" />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.queryByText(/this project uses its data/)).not.toBeInTheDocument();
  });
});
