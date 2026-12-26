import type { AgentUIMessage, TextFileDto, TextFileMeta } from '@repo/shared/agent';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { apiUrl } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { ChatLocationContext } from '../chat-location';
import { MessageView } from './MessageView';

/** CHAT-ATTACHMENTS-PLAN FA4.2 / FA11.3: file chips on the owner's message, and the viewer they open. */

const meta = (overrides: Partial<TextFileMeta>): TextFileMeta => ({
  id: 'f1',
  name: 'menu.md',
  mediaType: 'text/markdown',
  chars: 2_048,
  lines: 4,
  outlined: false,
  ...overrides,
});

function message(text: string, textFiles: TextFileMeta[]): AgentUIMessage {
  return {
    id: 'message-1',
    role: 'user',
    parts: [{ type: 'text', text }],
    metadata: {
      createdAt: '2026-11-07T10:00:00.000Z',
      runId: null,
      status: 'complete',
      sectionRefs: [],
      attachmentAssetIds: [],
      textFiles,
      optionId: null,
    },
  };
}

function renderMessage(value: AgentUIMessage) {
  return renderWithProviders(
    <ChatLocationContext value={{ projectId: 'project-1', sessionId: 'session-1' }}>
      <MessageView
        message={value}
        streaming={false}
        isLatest
        onUsePhoto={vi.fn<() => void>()}
        onSendText={vi.fn<() => void>()}
        onRedoComposer={vi.fn<() => void>()}
        onCancelQueued={vi.fn<() => void>()}
        onResend={vi.fn<() => void>()}
      />
    </ChatLocationContext>,
  );
}

function serveFile(file: TextFileDto) {
  const requests: string[] = [];
  server.use(
    http.get(
      apiUrl('/projects/:projectId/sessions/:sessionId/messages/:messageId/files/:fileId'),
      ({ request }) => {
        requests.push(new URL(request.url).pathname);
        return HttpResponse.json(file);
      },
    ),
  );
  return requests;
}

describe('file chips on a message', () => {
  it('shows only the chips for a message of only files', () => {
    renderMessage(message('', [meta({}), meta({ id: 'f2', name: 'prices.csv', chars: 900 })]));
    expect(screen.getByRole('button', { name: 'Open menu.md, 2 KB' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open prices.csv, 1 KB' })).toBeInTheDocument();
  });

  it('opens a Markdown file as safe Markdown, with Copy', async () => {
    const requests = serveFile({
      ...meta({}),
      text: '# Lunch menu\n\nPasta **12**\n\n<script>window.hacked = true</script>\n',
    });
    renderMessage(message('Use my menu', [meta({})]));

    await userEvent.click(screen.getByRole('button', { name: 'Open menu.md, 2 KB' }));

    expect(await screen.findByRole('heading', { name: 'Lunch menu' })).toBeInTheDocument();
    expect(screen.getByText('12').tagName).toBe('STRONG');
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.getByText(/2 KB · 4 lines/)).toBeInTheDocument();
    expect(requests).toEqual([
      '/api/v1/projects/project-1/sessions/session-1/messages/message-1/files/f1',
    ]);
  });

  it('opens a CSV file as plain text', async () => {
    const csv = meta({ id: 'f2', name: 'prices.csv', mediaType: 'text/csv', lines: 2 });
    serveFile({ ...csv, text: 'item,price\n# not a heading,30' });
    renderMessage(message('Prices', [csv]));

    await userEvent.click(screen.getByRole('button', { name: /Open prices\.csv/ }));

    const block = await screen.findByText(/item,price/);
    expect(block.tagName).toBe('PRE');
    expect(screen.queryByRole('heading', { name: 'not a heading' })).not.toBeInTheDocument();
  });

  it('says when a file is no longer available, with a retry', async () => {
    server.use(
      http.get(
        apiUrl('/projects/:projectId/sessions/:sessionId/messages/:messageId/files/:fileId'),
        () =>
          HttpResponse.json(
            { error: { code: 'NOT_FOUND', message: 'That file is no longer available.' } },
            { status: 404 },
          ),
      ),
    );
    renderMessage(message('Menu', [meta({})]));
    await userEvent.click(screen.getByRole('button', { name: /Open menu\.md/ }));
    expect(await screen.findByText('That file is no longer available.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again|Retry/ })).toBeInTheDocument();
  });
});
