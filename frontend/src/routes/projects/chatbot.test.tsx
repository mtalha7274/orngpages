import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import type { ProjectChatbot } from '@repo/shared/assistant';
import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { chatbotKey } from '@/features/chatbot/api';
import { queryKeys } from '@/lib/api/query-keys';
import { buildProject } from '@/test/fixtures';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './chatbot';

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
  bots: [],
  canMakeBots: true,
};

function setup(chatbot: ProjectChatbot) {
  const project = buildProject({ capabilities: ['chatbot'] });
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  queryClient.setQueryData(chatbotKey(project.id), chatbot);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/chatbot" element={<Component />} />
    </Routes>,
    { route: `/projects/${project.id}/chatbot`, queryClient },
  );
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
});
