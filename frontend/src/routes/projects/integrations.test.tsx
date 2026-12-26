import { ASSISTANT_PRODUCT_NAME, type GitHubLinkDto, type GitHubProjectDto } from '@repo/shared';
import type { ProjectChatbot } from '@repo/shared/assistant';
import type { ProjectBackendState } from '@repo/shared/backend';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { chatbotStatus } from '@/features/chatbot/words';
import { queryKeys } from '@/lib/api/query-keys';
import { buildProject, testSession } from '@/test/fixtures';
import { NO_BACKEND } from '@/test/msw/handlers/backend';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { Component } from './integrations';

const AT = '2026-12-23T10:00:00.000Z';
const LINK: GitHubLinkDto = {
  repoFullName: 'pool-pros/site',
  repoUrl: 'https://github.com/pool-pros/site',
  branch: 'main',
  private: true,
  status: 'active',
  lastError: null,
  errorCode: null,
  lastCommitSha: null,
  lastCommitUrl: null,
  lastPushedAt: AT,
  pending: false,
  settingsUrl: null,
  hold: null,
  lastPull: null,
};
const GITHUB: GitHubProjectDto = {
  available: true,
  allowed: true,
  connected: true,
  githubLogin: 'pool-pros',
  installations: [],
  pendingApprovals: [],
  link: LINK,
};
const SUPABASE: ProjectBackendState = {
  ...NO_BACKEND,
  available: true,
  backend: {
    kind: 'supabase',
    ref: 'abcdefghijklmnopqrst',
    name: 'Pool Pros data',
    region: 'eu-central-1',
    regionLabel: 'Frankfurt, Germany',
    organizationName: 'Pool Pros Ltd',
    status: 'paused',
    freePlan: true,
    dashboardUrl: 'https://supabase.com/dashboard/project/abcdefghijklmnopqrst',
    sharedWith: [],
    lastCheckedAt: AT,
    problem: null,
    connectedAt: AT,
  },
};
const BOT: ProjectChatbot = {
  available: true,
  connected: true,
  botId: '7c0d2f0e-3a55-4a3e-9a55-6a4f6d1b2c01',
  botName: 'Pool Pros helper',
  showPopup: true,
  botStatus: null,
  status: 'ok',
  lastSyncAt: AT,
  lastError: null,
  openUrl: 'https://bot.example.com/bots/1',
  scopes: ['memory'],
  bots: [],
  canMakeBots: true,
  needsPlan: false,
  plansUrl: 'https://bot.example.com/plans',
  learning: false,
};

function open(
  answers: { supabase?: ProjectBackendState; github?: GitHubProjectDto; chatbot?: ProjectChatbot },
  overrides: Parameters<typeof buildProject>[0] = {},
) {
  const asked: string[] = [];
  const answer = (name: 'supabase' | 'github' | 'chatbot') => () => {
    asked.push(name);
    const body = answers[name];
    return body ? HttpResponse.json(body) : HttpResponse.json({}, { status: 500 });
  };
  server.use(
    http.get('*/api/v1/projects/:projectId/backend', answer('supabase')),
    http.get('*/api/v1/projects/:projectId/github', answer('github')),
    http.get('*/api/v1/projects/:projectId/chatbot', answer('chatbot')),
  );
  const project = buildProject(overrides);
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  queryClient.setQueryData(queryKeys.project(project.id), project);
  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/integrations" element={<Component />} />
    </Routes>,
    { route: `/projects/${project.id}/integrations`, queryClient, session: testSession },
  );
  return asked;
}

/** EXTERNAL-BACKEND-PLAN EB6.17. */
describe('Integrations', () => {
  it('says what is connected and how it is doing', async () => {
    open({ supabase: SUPABASE, github: GITHUB, chatbot: BOT });
    expect(await screen.findByRole('link', { name: 'Supabase, Paused' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/integrations\/supabase$/),
    );
    expect(screen.getByText('Pool Pros data')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'GitHub, Connected' })).toBeInTheDocument();
    expect(screen.getByText('pool-pros/site')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: `${ASSISTANT_PRODUCT_NAME}, Connected` }),
    ).toHaveAttribute('href', expect.stringMatching(/\/integrations\/chatbot$/));
    expect(screen.getByText('Pool Pros helper')).toBeInTheDocument();
    // What each one is for stays once it's connected.
    expect(screen.getByText('Database, sign-in and files for your app')).toBeInTheDocument();
    expect(screen.getByText('Your code in your own repository')).toBeInTheDocument();
    expect(screen.getByText('A chat that answers your visitors')).toBeInTheDocument();
  });

  it('leaves out what the server hasn’t set up', async () => {
    open({
      supabase: SUPABASE,
      github: { ...GITHUB, available: false, link: null },
      chatbot: { ...BOT, available: false, connected: false },
    });
    expect(await screen.findByRole('link', { name: /^Supabase/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('shows someone the project is shared with its Supabase only, and asks for nothing else', async () => {
    const asked = open(
      { supabase: SUPABASE, github: GITHUB, chatbot: BOT },
      { access: { rights: ['view', 'code'], ownerName: 'Sam' } },
    );
    expect(await screen.findByRole('link', { name: /^Supabase/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(asked).toEqual(['supabase']);
  });

  it('keeps what loaded when another one fails', async () => {
    open({ github: GITHUB, chatbot: BOT });
    expect(await screen.findByRole('link', { name: 'GitHub, Connected' })).toBeInTheDocument();
    expect(screen.getByText('Your integrations didn’t load.')).toBeInTheDocument();
  });

  it.each([
    [{ connected: false }, undefined],
    [{ status: 'key_invalid' }, 'Reconnect needed'],
    [{ status: 'pick_bot', botId: null }, 'Choose a bot'],
    [{ showPopup: false }, 'Hidden'],
    [{ needsPlan: true }, 'Needs a plan'],
    [{ learning: true, botStatus: 'empty' }, 'Learning your pages'],
    [{ botStatus: 'out_of_credits' }, 'Out of credits'],
    [{ botStatus: 'on' }, 'Connected'],
  ] as const)('puts the chatbot’s state %o in words', (state, words) => {
    expect(chatbotStatus({ ...BOT, ...state })?.label).toBe(words);
  });
});
