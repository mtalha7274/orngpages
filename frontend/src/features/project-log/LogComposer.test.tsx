import type { LogAttachmentDto, LogEntryDto, LogPageDto, LogRef } from '@repo/shared/mcp';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProject, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { LogComposer } from './LogComposer';
import { ProjectLogPanel } from './ProjectLogPanel';

const AT = '2026-12-17T10:00:00.000Z';
/** A key's shape, put together here so secret scanners don't take the test for a leak. */
const FAKE_KEY = ['sk', 'live', 'abcdefghijklmnopqrstuvwx1234'].join('_');

const hero: LogRef = {
  type: 'element',
  pagePath: '/',
  sectionId: 'hero',
  label: 'Heading: “Clean pools”',
  kind: 'text',
  tag: 'h1',
  source: 'src/components/Hero.tsx:12:7',
  text: 'Clean pools',
  versionId: null,
};

function attachment(overrides: Partial<LogAttachmentDto>): LogAttachmentDto {
  return {
    id: '0193f1c2-0000-7000-8000-000000000001',
    entryId: null,
    kind: 'text',
    name: 'menu.md',
    mimeType: 'text/markdown',
    bytes: 20,
    width: null,
    height: null,
    chars: 20,
    savedToSite: null,
    expired: false,
    expiresAt: null,
    ...overrides,
  };
}

/** The composer's routes; records what it sends. */
function serve({ drafts = [] as LogAttachmentDto[] } = {}) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  server.use(
    http.get('*/api/v1/projects/:projectId/log/attachments', () => HttpResponse.json(drafts)),
    http.post('*/api/v1/projects/:projectId/log/attachments', async ({ request }) => {
      const body = (await request.json()) as { name: string; text: string };
      sent.push({ method: 'POST', path: 'attachments', body });
      return HttpResponse.json(attachment({ name: body.name, chars: body.text.length }));
    }),
    http.delete('*/api/v1/projects/:projectId/log/attachments/:id', ({ params }) => {
      sent.push({ method: 'DELETE', path: `attachments/${String(params.id)}`, body: null });
      return new HttpResponse(null, { status: 204 });
    }),
    http.post('*/api/v1/projects/:projectId/log/messages', async ({ request }) => {
      const body = await request.json();
      sent.push({ method: 'POST', path: 'messages', body });
      return HttpResponse.json({
        id: 'm1',
        author: 'OWNER',
        kind: 'MESSAGE',
        clientName: null,
        text: 'x',
        data: {},
        readAt: null,
        readBy: null,
        createdAt: AT,
      } satisfies LogEntryDto);
    }),
  );
  return sent;
}

function renderComposer(props: Partial<Parameters<typeof LogComposer>[0]> = {}) {
  const handlers = {
    onAddRefs: vi.fn<(refs: LogRef[]) => void>(),
    onRemoveRef: vi.fn<(ref: LogRef) => void>(),
    onClearRefs: vi.fn<() => void>(),
    onSent: vi.fn<(entry: LogEntryDto) => void>(),
  };
  renderWithProviders(
    <LogComposer
      projectId="project-1"
      app="Claude"
      workingApp={null}
      refs={[]}
      focusNonce={0}
      {...handlers}
      {...props}
    />,
    { session: testSession },
  );
  return handlers;
}

const field = () => screen.getByRole('textbox', { name: 'Message to your AI' });

beforeEach(() => localStorage.clear());
afterEach(() => useDraftPrefillStore.getState().clear());

describe('the message field to your AI (YOUR-AI-PLAN YA3.3)', () => {
  it('sends the words with the picked element and an uploaded file, then clears', async () => {
    const sent = serve();
    const handlers = renderComposer({ refs: [hero] });
    expect(screen.getByPlaceholderText('Tell Claude what to change…')).toBeInTheDocument();
    expect(screen.getByText('Heading: “Clean pools”')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('log-text-input'), {
      target: { files: [new File(['# Menu\n\nTacos $4'], 'menu.md', { type: 'text/markdown' })] },
    });
    await waitFor(() => expect(sent.some((call) => call.path === 'attachments')).toBe(true));
    fireEvent.change(field(), { target: { value: 'Use this menu on the hero' } });
    const send = screen.getByRole('button', { name: 'Send' });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(handlers.onSent).toHaveBeenCalled());
    expect(sent.find((call) => call.path === 'messages')?.body).toEqual({
      text: 'Use this menu on the hero',
      refs: [hero],
      attachmentIds: ['0193f1c2-0000-7000-8000-000000000001'],
    });
    expect(handlers.onClearRefs).toHaveBeenCalled();
    expect(field()).toHaveValue('');
    expect(screen.queryByTestId('text-file-chip')).not.toBeInTheDocument();
  });

  it('needs words: files alone wait (YA0.10)', async () => {
    serve({ drafts: [attachment({})] });
    renderComposer();
    expect(await screen.findByText('menu.md')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('keeps a key out of a message and says where keys go (YA2.8)', async () => {
    const sent = serve();
    renderComposer();
    fireEvent.change(screen.getByTestId('log-text-input'), {
      target: {
        files: [
          new File([`STRIPE=${FAKE_KEY}`], 'keys.txt', {
            type: 'text/plain',
          }),
        ],
      },
    });
    const chip = await screen.findByTestId('text-file-chip');
    expect(await within(chip).findByText(/keys go on the Secrets page/)).toBeInTheDocument();
    expect(sent.some((call) => call.path === 'attachments')).toBe(false);
  });

  it('takes a removed upload off the server too', async () => {
    const sent = serve({ drafts: [attachment({})] });
    renderComposer();
    fireEvent.click(await screen.findByRole('button', { name: /Remove menu\.md/ }));
    await waitFor(() =>
      expect(sent).toContainEqual({
        method: 'DELETE',
        path: 'attachments/0193f1c2-0000-7000-8000-000000000001',
        body: null,
      }),
    );
  });

  it('takes "Ask the AI" from elsewhere: the words typed in, the file as a reference (YA3.6)', async () => {
    serve();
    const handlers = renderComposer();
    const file: LogRef = { type: 'file', path: 'src/pages/Home.tsx' };
    useDraftPrefillStore.getState().prefill('In src/pages/Home.tsx, ', 'project-1', [file]);
    await waitFor(() => expect(field()).toHaveValue('In src/pages/Home.tsx, '));
    expect(handlers.onAddRefs).toHaveBeenCalledWith([file]);
    expect(useDraftPrefillStore.getState().text).toBeNull();
  });

  it('keeps the words across a reload', () => {
    serve();
    localStorage.setItem('orngpages-log-draft:project-1', 'Half a thought');
    renderComposer();
    expect(field()).toHaveValue('Half a thought');
  });

  it('is locked with the reason while an admin is signed in as the owner', () => {
    serve();
    renderComposer({ locked: 'Signed in as the owner: you can read their messages, not send one' });
    expect(
      screen.getByRole('button', {
        name: 'Signed in as the owner: you can read their messages, not send one',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });
});

function servePage(page: Partial<LogPageDto>) {
  const sent: string[] = [];
  server.use(
    http.get('*/api/v1/projects/:projectId', () =>
      HttpResponse.json(buildProject({ id: 'project-1' })),
    ),
    http.get('*/api/v1/projects/:projectId/log', () =>
      HttpResponse.json({ entries: [], before: null, connections: [], ...page }),
    ),
    http.post('*/api/v1/projects/:projectId/log/messages/:id/withdraw', ({ params }) => {
      sent.push(`withdraw:${String(params.id)}`);
      return HttpResponse.json({});
    }),
    http.post('*/api/v1/projects/:projectId/log/attachments/:id/save-to-site', ({ params }) => {
      sent.push(`save:${String(params.id)}`);
      return HttpResponse.json({ assetId: 'a1', url: 'https://assets.example/a1.webp' });
    }),
    http.get('*/api/v1/projects/:projectId/log/attachments/:id/file', () =>
      HttpResponse.text('', { status: 410 }),
    ),
  );
  return sent;
}

const message = (overrides: Partial<LogEntryDto>): LogEntryDto => ({
  id: '0193f1c2-0000-7000-8000-0000000000aa',
  author: 'OWNER',
  kind: 'MESSAGE',
  clientName: null,
  text: 'Make the heading bigger',
  data: { refs: [hero], attachmentIds: ['i1'] },
  readAt: null,
  readBy: null,
  createdAt: AT,
  ...overrides,
});

describe('a message to your AI in the log (YA3.5)', () => {
  it('shows what it points at, its image with "Add to my images", and Withdraw while unread', async () => {
    const sent = servePage({
      connections: [{ grantId: 'g1', clientName: 'Claude', lastUsedAt: AT }],
      entries: [message({})],
      attachments: [
        attachment({
          id: 'i1',
          entryId: '0193f1c2-0000-7000-8000-0000000000aa',
          kind: 'image',
          name: 'photo.png',
          mimeType: 'image/png',
        }),
      ],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    const words = await screen.findByText('Make the heading bigger');
    const bubble = words.closest('div.items-end')! as HTMLElement;
    expect(within(bubble).getByText('Heading: “Clean pools”')).toBeInTheDocument();
    expect(within(bubble).getByRole('button', { name: 'Open photo.png' })).toBeInTheDocument();
    fireEvent.click(within(bubble).getByRole('button', { name: 'Add to my images' }));
    await waitFor(() => expect(sent).toContain('save:i1'));
    fireEvent.click(within(bubble).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(sent).toContain('withdraw:0193f1c2-0000-7000-8000-0000000000aa'));
  });

  it('says withdrawn, and offers nothing more on it', async () => {
    servePage({
      entries: [message({ data: { refs: [], withdrawnAt: AT }, readAt: AT })],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
  });

  it('says the answer is in the app when it read the message and posted nothing since', async () => {
    servePage({
      connections: [{ grantId: 'g1', clientName: 'Claude', lastUsedAt: AT }],
      entries: [message({ readAt: '2020-01-01T00:00:00.000Z', readBy: 'Claude' })],
    });
    renderWithProviders(<ProjectLogPanel projectId="project-1" />, { session: testSession });
    expect(
      await screen.findByText('Claude read this. Its answer is in Claude.'),
    ).toBeInTheDocument();
  });
});
