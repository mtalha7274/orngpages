import type {
  GitHubCallbackDto,
  GitHubCallbackRequest,
  GitHubConnectDto,
  GitHubConnectRequest,
  GitHubLinkRequest,
  GitHubProjectDto,
  GitHubPushAnywayRequest,
  GitHubRepoDto,
  GitHubResolveRequest,
  GitHubReturnTo,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { integrationPath } from '@/features/integrations/paths';
import { apiRequest } from '@/lib/api/http';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/github`;

/** CE5.9: under the project's keys, so they go with the project. */
export const githubKeys = {
  state: (projectId: string) => ['projects', projectId, 'github'] as const,
  repos: (projectId: string, installationId: number) =>
    ['projects', projectId, 'github', 'repos', installationId] as const,
};

/** The card's state; polls while a sync is queued or running. The server checks the installations and the
 * branch with GitHub when it's fetched (GITHUB-CONNECT-PLAN GC1.1, GC10.1, at most once a minute), so coming back from a GitHub tab refetches it. */
export const githubStateQuery = (projectId: string) =>
  queryOptions({
    queryKey: githubKeys.state(projectId),
    queryFn: ({ signal }) => apiRequest<GitHubProjectDto>(base(projectId), { signal }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.link?.pending ? 5_000 : false),
  });

export const githubReposQuery = (projectId: string, installationId: number) =>
  queryOptions({
    queryKey: githubKeys.repos(projectId, installationId),
    queryFn: ({ signal }) =>
      apiRequest<GitHubRepoDto[]>(`${base(projectId)}/repos?installationId=${installationId}`, {
        signal,
        timeoutMs: 30_000,
      }),
    staleTime: 30_000,
    // GC4.4: back from adding a repo to the app on GitHub.
    refetchOnWindowFocus: true,
  });

/** Remembered for "Finish connecting" when GitHub comes back without our state (an install started on GitHub). */
const LAST_PROJECT_KEY = 'github:last-project';
const LAST_RETURN_KEY = 'github:last-return';

export function rememberConnectingProject(projectId: string, returnTo: GitHubReturnTo): void {
  try {
    sessionStorage.setItem(LAST_PROJECT_KEY, projectId);
    sessionStorage.setItem(LAST_RETURN_KEY, returnTo);
  } catch {
    // Private mode: "Finish connecting" then goes back to the projects list.
  }
}

export function connectingProject(): string | null {
  try {
    return sessionStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

/** GC2.3: where the last connect started (the Code view's card or Settings). */
export function connectingReturnTo(): GitHubReturnTo {
  try {
    return sessionStorage.getItem(LAST_RETURN_KEY) === 'settings' ? 'settings' : 'code';
  } catch {
    return 'code';
  }
}

/** GC2.3: the page the card lives on: GitHub's under Integrations (`settings`, where it was until 2026-12-23), or the
 * Code view, which reopens the card. */
export function githubReturnPath(projectId: string, returnTo: GitHubReturnTo): string {
  return returnTo === 'settings'
    ? integrationPath(projectId, 'github')
    : `/projects/${encodeURIComponent(projectId)}/code`;
}

export function connectGitHub(body: GitHubConnectRequest): Promise<GitHubConnectDto> {
  rememberConnectingProject(body.projectId, body.returnTo ?? 'code');
  return apiRequest('/integrations/github/connect', { method: 'POST', body });
}

/** GC6.2: forget the GitHub sign-in so another GitHub account can connect. Linked repos keep pushing. */
export function forgetGitHubAuthorization(): Promise<void> {
  return apiRequest('/integrations/github/authorization', { method: 'DELETE' });
}

export function finishGitHubCallback(body: GitHubCallbackRequest): Promise<GitHubCallbackDto> {
  return apiRequest('/integrations/github/callback', { method: 'POST', body, timeoutMs: 30_000 });
}

export function linkGitHubRepo(
  projectId: string,
  body: GitHubLinkRequest,
): Promise<GitHubProjectDto> {
  return apiRequest(`${base(projectId)}/link`, { method: 'POST', body, timeoutMs: 30_000 });
}

/** GC10.1: Sync now: what's new on GitHub comes in, then the project's changes go out. */
export function syncWithGitHub(projectId: string): Promise<GitHubProjectDto> {
  return apiRequest(`${base(projectId)}/push`, { method: 'POST' });
}

/** CE1.19: yes to the held files `key` stands for. */
export function pushAnyway(projectId: string, key: string): Promise<GitHubProjectDto> {
  const body: GitHubPushAnywayRequest = { key };
  return apiRequest(`${base(projectId)}/push-anyway`, { method: 'POST', body });
}

/** GC10.5 to GC10.7: the owner's answer to what a pull waits for, bound to the commit they were shown. */
export function resolvePull(
  projectId: string,
  body: GitHubResolveRequest,
): Promise<GitHubProjectDto> {
  return apiRequest(`${base(projectId)}/resolve`, { method: 'POST', body });
}

export function disconnectGitHub(projectId: string): Promise<GitHubProjectDto> {
  return apiRequest(base(projectId), { method: 'DELETE' });
}
