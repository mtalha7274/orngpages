import type { AuthSession } from '@repo/shared';
import { LOG_MESSAGE_MAX } from '@repo/shared/mcp';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';
import { firstLogMessage, startFromPrompt } from './start-from-prompt';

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
    expect(posted).toEqual([{ text: 'A pool cleaning business in Austin' }]);
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('pending-prompt:'))).toEqual(
      [],
    );
  });

  it('with the chat on, waits for the new chat to send it, as before', async () => {
    signIn(true);
    const to = await startFromPrompt(createTestQueryClient(), 'A salon');
    expect(to).toMatch(/\/start$/);
  });

  it('puts the images and text files in the message, within its limit', () => {
    const message = firstLogMessage(
      'A salon',
      [{ id: 'a1', url: 'https://cdn.example/a.jpg', mimeType: 'image/jpeg', name: 'front.jpg' }],
      [{ id: 'f1', name: 'prices.md', mediaType: 'text/markdown', text: 'Cut: $40' }],
    );
    expect(message).toBe(
      'A salon\n\nImages I added (on the site already):\n- front.jpg: https://cdn.example/a.jpg\n\nFrom prices.md:\n\nCut: $40',
    );
    const long = firstLogMessage(
      'A salon',
      [],
      [{ id: 'f1', name: 'menu.md', mediaType: 'text/markdown', text: 'x'.repeat(10_000) }],
    );
    expect(long.length).toBe(LOG_MESSAGE_MAX);
    expect(long).toMatch(/cut to fit\.\)$/);
  });
});
