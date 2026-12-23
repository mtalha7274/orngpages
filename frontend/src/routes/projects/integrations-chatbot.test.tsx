import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import type { ProjectChatbot } from '@repo/shared/assistant';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { chatbotKey } from '@/features/chatbot/api';
import { queryKeys } from '@/lib/api/query-keys';
import { apiUrl, buildProject } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './integrations-chatbot';

const CONNECTED: ProjectChatbot = {
  available: true,
  connected: true,
  botId: 'b1',
  botName: 'Blue Lagoon Pools',
  showPopup: true,
  botStatus: null,
  status: 'ok',
  lastSyncAt: null,
  lastError: null,
  openUrl: 'https://bot.example.com/bots/b1',
  scopes: ['memory', 'answers', 'conversations', 'bots'],
  bots: [{ id: 'b1', name: 'Blue Lagoon Pools', status: 'on', needsPlan: false, alsoOn: [] }],
  canMakeBots: true,
  needsPlan: false,
  plansUrl: 'https://bot.example.com/plans',
  learning: false,
};

const SPAS = {
  id: 'b2',
  name: 'Blue Lagoon Spas',
  status: 'on' as const,
  needsPlan: false,
  alsoOn: ['Spa site'],
};

function setup(chatbot: ProjectChatbot) {
  const project = buildProject({ capabilities: ['chatbot'], status: 'PUBLISHED' });
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  queryClient.setQueryData(chatbotKey(project.id), chatbot);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/integrations/chatbot" element={<Component />} />
    </Routes>,
    { route: `/projects/${project.id}/integrations/chatbot`, queryClient },
  );
  return project;
}

/** ORNGBOT-CONNECT-PLAN OC2.4, OC2.12: the Chatbot tab's states. */
describe('Chatbot tab', () => {
  it('shows the connected bot', () => {
    setup(CONNECTED);
    expect(screen.getByText('Blue Lagoon Pools')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Show the chat on your site' })).toBeInTheDocument();
  });

  it('says a suspended OrngBot account is suspended, not connected (OC2.12)', () => {
    setup({ ...CONNECTED, status: 'suspended' });
    expect(
      screen.getByText(`Your ${ASSISTANT_PRODUCT_NAME} account is suspended`),
    ).toBeInTheDocument();
    expect(screen.queryByText('Blue Lagoon Pools')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('switch', { name: 'Show the chat on your site' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
  });

  it('switches the connected bot to another one it reaches (OC2.13)', async () => {
    const picked: unknown[] = [];
    server.use(
      http.post(apiUrl('/projects/:projectId/chatbot/bot'), async ({ request }) => {
        picked.push(await request.json());
        return HttpResponse.json({
          ...CONNECTED,
          botId: 'b2',
          botName: 'Blue Lagoon Spas',
          openUrl: 'https://bot.example.com/bots/b2',
          bots: [CONNECTED.bots[0], SPAS],
        });
      }),
    );
    setup({ ...CONNECTED, bots: [...CONNECTED.bots, SPAS] });
    await userEvent.click(screen.getByRole('button', { name: /Switch bot/ }));
    // The other bot shows where else it's used; the connected one isn't offered again.
    expect(screen.getByText('Also on Spa site')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Use this bot' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Use this bot' }));
    await waitFor(() => expect(picked).toEqual([{ botId: 'b2' }]));
    await waitFor(() => expect(screen.getAllByText('Blue Lagoon Spas')[0]).toBeInTheDocument());
  });

  it('offers no switch when there is nothing to switch to', () => {
    setup({ ...CONNECTED, canMakeBots: false });
    expect(screen.queryByRole('button', { name: /Switch bot/ })).not.toBeInTheDocument();
  });

  it('says a bot without an OrngBot plan answers only in the test chat, with a way to choose one', () => {
    setup({ ...CONNECTED, botStatus: 'plan_paused', needsPlan: true });
    expect(screen.getByText(/answers only in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Choose a plan/ })).toHaveAttribute(
      'href',
      'https://bot.example.com/plans',
    );
  });

  it('lets the owner choose another bot when the one before is gone', () => {
    setup({ ...CONNECTED, status: 'bot_gone', bots: [SPAS], canMakeBots: false });
    expect(screen.getByText(/was deleted or moved/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use this bot' })).toBeInTheDocument();
  });

  it('marks a bot in the picker that needs a plan', () => {
    setup({
      ...CONNECTED,
      status: 'pick_bot',
      botId: null,
      bots: [{ ...SPAS, needsPlan: true, status: 'plan_paused', alsoOn: [] }],
    });
    expect(screen.getByText(`Needs a ${ASSISTANT_PRODUCT_NAME} plan`)).toBeInTheDocument();
  });

  it('says the pages are on their way to a new bot, not that its memory is empty, until they arrive', async () => {
    server.use(
      http.get(apiUrl('/projects/:projectId/chatbot'), () =>
        HttpResponse.json({ ...CONNECTED, learning: false, botStatus: null }),
      ),
    );
    setup({ ...CONNECTED, learning: true, botStatus: 'empty' });
    expect(screen.getByRole('status')).toHaveTextContent('Adding your pages to its memory…');
    expect(screen.queryByText(/Nothing in its memory yet/)).not.toBeInTheDocument();
    // The tab checks again while the pages are on their way, and settles once they're in.
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument(), {
      timeout: 4_000,
    });
    expect(screen.queryByText(/Nothing in its memory yet/)).not.toBeInTheDocument();
  });

  it('says an empty bot fills only from notes when the connection may not read the pages', () => {
    setup({ ...CONNECTED, botStatus: 'empty', scopes: ['answers', 'conversations'] });
    expect(screen.getByText(/doesn’t read your pages/)).toBeInTheDocument();
  });
});
