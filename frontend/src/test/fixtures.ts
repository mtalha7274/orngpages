import type { AuthSession, Page, Project } from '@repo/shared';
import { getMockDb } from './msw/db';
import { buildMockDraft } from './msw/mock-page';

export const testSession: AuthSession = {
  accessToken: 'access-token-1',
  user: {
    id: 'user-1',
    email: 'owner@example.com',
    name: 'Sam Owner',
    emailVerifiedAt: null,
    features: [],
  },
};

export function buildProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-1',
    name: 'Crystal Clear Pools',
    slug: 'crystal-clear-pools',
    businessType: 'pool-spa',
    intakeAnswers: {},
    missingFacts: [],
    status: 'DRAFT',
    intakeCompletedAt: '2026-09-13T10:00:00.000Z',
    contentVersion: 3,
    liveContentVersion: null,
    liveUrl: null,
    customDomain: null,
    publishedAt: null,
    createdAt: '2026-09-13T10:00:00.000Z',
    updatedAt: '2026-09-13T10:00:00.000Z',
    capabilities: [],
    ...overrides,
  };
}

/** Absolute API URL for MSW handlers (the client resolves VITE_API_BASE_URL against the page origin). */
export function apiUrl(path: string): string {
  return `${window.location.origin}/api/v1${path}`;
}

/** Seeds a complete page for the project (the mock's page builder) so the builder route has something to show. */
export function seedPage(project: Project): Page {
  const db = getMockDb();
  const { preview } = buildMockDraft(db, project.intakeAnswers, { rank: 0, batchId: 'seed' });
  const page: Page = {
    ...preview,
    contentVersion: project.contentVersion,
    liveContentVersion: project.liveContentVersion,
    liveUrl: project.liveUrl,
  };
  db.pages[project.id] = page;
  return page;
}
