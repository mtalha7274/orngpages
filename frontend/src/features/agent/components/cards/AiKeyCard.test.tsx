import type { AiKeyDto, ProjectAiState } from '@repo/shared/app';
import { queryOptions } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { AiKeyCard } from './AiKeyCard';

const SECRET = `opk_test_${'a'.repeat(32)}`;
const REQUESTED = '2026-11-14T10:00:00.000Z';
let keys: AiKeyDto[] = [];

const key = (overrides: Partial<AiKeyDto>): AiKeyDto => ({
  id: 'k1',
  kind: 'secret',
  name: 'Zapier',
  prefix: SECRET.slice(0, 13),
  monthlyCapCredits: null,
  spentCredits: 0,
  calls: 0,
  paused: false,
  revoked: false,
  lastUsedAt: null,
  createdAt: '2026-11-14T10:00:05.000Z',
  createdBy: 'owner',
  ...overrides,
});

const createAiKey =
  vi.fn<
    (
      projectId: string,
      input: { name: string; monthlyCapCredits: number | null },
    ) => Promise<unknown>
  >();

vi.mock('@/features/ai/api', () => ({
  aiKey: (projectId: string) => ['project', projectId, 'ai'],
  aiQuery: (projectId: string) =>
    queryOptions({
      queryKey: ['project', projectId, 'ai'],
      queryFn: async (): Promise<ProjectAiState> => ({
        on: true,
        available: true,
        month: { credits: 0, calls: 0 },
        tasks: [],
        tasksError: null,
        keys,
        baseUrl: 'https://app.example/api/v1/ai',
        keysLimit: 10,
      }),
    }),
  createAiKey: (projectId: string, input: { name: string; monthlyCapCredits: number | null }) =>
    createAiKey(projectId, input),
}));

function renderCard() {
  return renderWithProviders(
    <Routes>
      <Route
        path="/projects/:projectId/*"
        element={<AiKeyCard name="Zapier" monthlyCapCredits={5} requestedAt={REQUESTED} />}
      />
    </Routes>,
    { route: '/projects/p1/chat' },
  );
}

/** AI-KEYS-PLAN AK8.4: the chat's key card: made by the owner's click, shown once, then only by its prefix. */
describe('AiKeyCard', () => {
  beforeEach(() => {
    keys = [
      key({ kind: 'site', name: 'This site', prefix: null, createdAt: '2026-11-01T00:00:00.000Z' }),
    ];
    createAiKey.mockReset();
  });

  it('creates the key on Create and shows it once with the base URL', async () => {
    createAiKey.mockResolvedValue({ key: key({}), secret: SECRET });
    renderCard();
    expect(screen.getByText(/at most 5 credits a month/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(createAiKey).toHaveBeenCalledWith('p1', { name: 'Zapier', monthlyCapCredits: 5 });
    expect(await screen.findByText(SECRET)).toBeInTheDocument();
    expect(screen.getByText('https://app.example/api/v1/ai')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('after a reload, shows the key made from this card by its prefix only', async () => {
    keys = [...keys, key({})];
    renderCard();
    expect(
      await screen.findByText(new RegExp(`Made \\(${SECRET.slice(0, 13)}…\\)`)),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage it in AI' })).toHaveAttribute(
      'href',
      '/projects/p1/ai',
    );
  });
});
