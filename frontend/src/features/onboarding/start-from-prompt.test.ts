import type { AuthSession } from '@repo/shared';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';
import { startFromPrompt } from './start-from-prompt';

function signIn(builderChat: boolean) {
  const session: AuthSession = {
    ...testSession,
    user: { ...testSession.user, ...(builderChat ? {} : { builderChat: false }) },
  };
  useAuthStore.getState().setSession(session);
}

describe('starting from a description (MCP-FIRST-PLAN MF2.3)', () => {
  afterEach(() => sessionStorage.clear());

  it('with the chat off, posts it to the log and opens the builder', async () => {
    signIn(false);
    const posted: unknown[] = [];
    server.use(
      http.post('*/api/v1/projects/:projectId/log/messages', async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    const to = await startFromPrompt(createTestQueryClient(), 'A pool cleaning business in Austin');
    expect(to).toMatch(/^\/projects\/[^/]+$/);
    expect(posted).toEqual([{ text: 'A pool cleaning business in Austin', attachmentIds: [] }]);
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('pending-prompt:'))).toEqual(
      [],
    );
  });

  it('with the chat on, waits for the new chat to send it, as before', async () => {
    signIn(true);
    const to = await startFromPrompt(createTestQueryClient(), 'A salon');
    expect(to).toMatch(/\/start$/);
  });

  it("with the chat off, sends its text files as the message's own files (YOUR-AI-PLAN YA1.5)", async () => {
    signIn(false);
    const posted: unknown[] = [];
    server.use(
      http.post('*/api/v1/projects/:projectId/log/attachments', async ({ request }) => {
        const body = (await request.json()) as { name: string };
        return HttpResponse.json({ id: `file-${body.name}` });
      }),
      http.post('*/api/v1/projects/:projectId/log/messages', async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    await startFromPrompt(
      createTestQueryClient(),
      'A salon',
      [],
      [{ id: 'f1', name: 'prices.md', mediaType: 'text/markdown', text: 'Cut: $40' }],
    );
    expect(posted).toEqual([{ text: 'A salon', attachmentIds: ['file-prices.md'] }]);
  });
});
