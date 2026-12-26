import {
  type GitHubHoldDto,
  type GitHubInstallationDto,
  type GitHubLinkDto,
  type GitHubProjectDto,
  type GitHubRepoDto,
  PRODUCT_NAME,
} from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, buildProject, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { githubStateQuery } from './api';
import { GitHubPanel } from './GitHubPanel';

/** GITHUB-CONNECT-PLAN GC10.3: the card's states (GC2) and the fix for each failed action (GC3, GC5). */

const project = buildProject();
const STATE_URL = apiUrl(`/projects/${project.id}/github`);

const INSTALLATION: GitHubInstallationDto = {
  id: 11,
  accountLogin: 'sam',
  accountType: 'User',
  repositorySelection: 'all',
  settingsUrl: 'https://github.com/settings/installations/11',
};

const BASE: GitHubProjectDto = {
  available: true,
  allowed: true,
  connected: true,
  githubLogin: 'sam',
  installations: [INSTALLATION],
  pendingApprovals: [],
  link: null,
};

const LINK: GitHubLinkDto = {
  repoFullName: 'sam/crystal-clear-pools',
  repoUrl: 'https://github.com/sam/crystal-clear-pools',
  branch: 'main',
  private: true,
  status: 'active',
  lastError: null,
  errorCode: null,
  lastCommitSha: null,
  lastCommitUrl: null,
  lastPushedAt: null,
  pending: false,
  settingsUrl: null,
  hold: null,
  lastPull: null,
};

function repo(id: number, overrides: Partial<GitHubRepoDto> = {}): GitHubRepoDto {
  return {
    id,
    fullName: `sam/repo-${id}`,
    private: true,
    defaultBranch: 'main',
    empty: true,
    canPush: true,
    archived: false,
    ...overrides,
  };
}

function githubError(code: string, message: string, details?: object, status = 409) {
  return HttpResponse.json({ error: { code, message, details } }, { status });
}

/** Like the Code view and Settings: the card reads its state from the server. */
function Card({ returnTo }: { returnTo: 'code' | 'settings' }) {
  const { data } = useQuery(githubStateQuery(project.id));
  return data ? <GitHubPanel project={project} state={data} returnTo={returnTo} /> : null;
}

function renderCard(state: GitHubProjectDto, returnTo: 'code' | 'settings' = 'code') {
  server.use(http.get(STATE_URL, () => HttpResponse.json(state)));
  // The pick step loads the repo list right away; tests that need repos mock them first.
  if (!reposMocked) mockRepos([]);
  reposMocked = false;
  return renderWithProviders(<Card returnTo={returnTo} />, { session: testSession });
}

/** Records connect requests; answers with a GitHub URL unless told otherwise. */
function mockConnect(url: string | null = 'https://github.com/apps/orngpages/installations/new') {
  const bodies: unknown[] = [];
  server.use(
    http.post(apiUrl('/integrations/github/connect'), async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ url });
    }),
  );
  return bodies;
}

function stubLocation() {
  const assign = vi.fn<(url: string) => void>();
  vi.stubGlobal('location', { href: window.location.href, origin: window.location.origin, assign });
  return assign;
}

/** One file's choices in a conflict. */
const file = (path: string) => within(screen.getByRole('group', { name: path }));

let reposMocked = false;

function mockRepos(repos: GitHubRepoDto[], installationId = INSTALLATION.id) {
  reposMocked = true;
  server.use(
    http.get(apiUrl(`/projects/${project.id}/github/repos`), ({ request }) =>
      new URL(request.url).searchParams.get('installationId') === String(installationId)
        ? HttpResponse.json(repos)
        : HttpResponse.json([]),
    ),
  );
}

function mockLinkError(code: string, message: string, details?: object) {
  server.use(
    http.post(apiUrl(`/projects/${project.id}/github/link`), () =>
      githubError(code, message, details),
    ),
  );
}

describe('GitHubPanel states (GC2)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers a plan when GitHub is not on the plan', async () => {
    renderCard({ ...BASE, allowed: false, connected: false, installations: [] });
    expect(await screen.findByText('Comes with Starter')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose a plan' })).toHaveAttribute(
      'href',
      '/billing#plans',
    );
  });

  it('connects with mode auto and remembers where it started', async () => {
    renderCard({ ...BASE, connected: false, githubLogin: null, installations: [] }, 'settings');
    const bodies = mockConnect();
    const assign = stubLocation();
    await userEvent.click(await screen.findByRole('button', { name: 'Connect GitHub' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://github.com/apps/orngpages/installations/new'),
    );
    expect(bodies).toEqual([{ projectId: project.id, mode: 'auto', returnTo: 'settings' }]);
    // GC2.4: stays busy while the browser leaves.
    expect(screen.getByRole('button', { name: 'Connect GitHub' })).toBeDisabled();
  });

  it.each([
    ['connecting', { connected: false, githubLogin: null }],
    ['installing', {}],
  ])('recommends "Only select repositories" when %s (CE5.11)', async (_step, state) => {
    renderCard({ ...BASE, ...state, installations: [] });
    expect(await screen.findByText(/choose “Only select repositories”/)).toBeInTheDocument();
    expect(screen.queryByText(/any choice works/)).not.toBeInTheDocument();
  });

  it('asks to install the app when connected with nothing installed (GC2.1)', async () => {
    renderCard({ ...BASE, installations: [] });
    expect(await screen.findByText('Install the app on your GitHub account')).toBeInTheDocument();
    const bodies = mockConnect();
    stubLocation();
    await userEvent.click(screen.getByRole('button', { name: 'Install on GitHub' }));
    await waitFor(() =>
      expect(bodies).toEqual([{ projectId: project.id, mode: 'install', returnTo: 'code' }]),
    );
  });

  it('waits for an organisation owner and checks again (GC2.2)', async () => {
    let calls = 0;
    server.use(
      http.get(STATE_URL, () => {
        calls += 1;
        return HttpResponse.json({
          ...BASE,
          installations: [],
          pendingApprovals: [{ accountLogin: 'acme', requestedAt: '2026-11-05T10:00:00.000Z' }],
        });
      }),
    );
    renderWithProviders(<Card returnTo="code" />, { session: testSession });
    expect(await screen.findByText("Waiting for acme's owner to approve")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(calls).toBe(2));
  });

  it('shows who is connected and forgets the sign-in (GC6.2)', async () => {
    let forgotten = false;
    server.use(
      http.delete(apiUrl('/integrations/github/authorization'), () => {
        forgotten = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(STATE_URL, () =>
        HttpResponse.json(
          forgotten
            ? { ...BASE, connected: false, githubLogin: null, installations: [] }
            : { ...BASE, installations: [] },
        ),
      ),
    );
    renderWithProviders(<Card returnTo="code" />, { session: testSession });
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent('Signed in as sam');
    await userEvent.click(screen.getByRole('button', { name: 'Use another GitHub account' }));
    expect(await screen.findByRole('button', { name: 'Connect GitHub' })).toBeInTheDocument();
  });
});

describe('GitHubPanel errors (GC3, GC9.3)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('says the app is gone and installs again', async () => {
    renderCard(BASE);
    mockLinkError('GITHUB_INSTALLATION_GONE', "The app isn't installed on sam any more.", {
      account: 'sam',
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Create and push' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("The app isn't installed on sam any more.");
    const bodies = mockConnect();
    stubLocation();
    await userEvent.click(within(alert).getByRole('button', { name: 'Install again' }));
    await waitFor(() =>
      expect(bodies).toEqual([{ projectId: project.id, mode: 'install', returnTo: 'code' }]),
    );
  });

  it('links to GitHub for outdated permissions', async () => {
    renderCard(BASE);
    mockLinkError(
      'GITHUB_PERMISSIONS_OUTDATED',
      "Approve the app's updated permissions on GitHub, then try again.",
      { url: 'https://github.com/settings/installations/11' },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Create and push' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('link', { name: /Review on GitHub/ })).toHaveAttribute(
      'href',
      'https://github.com/settings/installations/11',
    );
  });

  it('moves to an existing empty repo when the organisation blocks creating', async () => {
    mockRepos([repo(1)]);
    renderCard(BASE);
    mockLinkError(
      'GITHUB_ORG_NO_CREATE',
      "sam doesn't let members create repositories. Ask an owner, or pick an empty one.",
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Create and push' }));
    const alert = await screen.findByRole('alert');
    await userEvent.click(within(alert).getByRole('button', { name: 'Use an existing empty one' }));
    expect(screen.getByRole('radio', { name: /repo-1/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Push to this repository' })).toBeInTheDocument();
  });

  it('focuses the name when GitHub refuses it', async () => {
    renderCard(BASE);
    mockLinkError('GITHUB_NAME_INVALID', "GitHub didn't accept that name: it's reserved.");
    await userEvent.click(await screen.findByRole('button', { name: 'Create and push' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("GitHub didn't accept that name");
    expect(screen.getByLabelText('Repository name')).toHaveFocus();
  });

  it("asks before replacing another repo's files, then replaces them (GC0.3)", async () => {
    mockRepos([repo(1, { empty: false })]);
    renderCard(BASE);
    const bodies: unknown[] = [];
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/link`), async ({ request }) => {
        const body = (await request.json()) as { replace?: boolean };
        bodies.push(body);
        return body.replace
          ? HttpResponse.json({ ...BASE, link: LINK })
          : githubError(
              'GITHUB_REPO_NOT_EMPTY',
              'repo-1 already has files (README.md, LICENSE). Replace them with your site? Their history stays on GitHub.',
              { files: ['README.md', 'LICENSE'] },
            );
      }),
    );
    await userEvent.click(await screen.findByRole('radio', { name: /repo-1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Push to this repository' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('README.md, LICENSE');
    await userEvent.click(screen.getByRole('button', { name: 'Replace files and push' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ repoId: 1, replace: true });
  });

  it('offers a new repo instead of replacing', async () => {
    mockRepos([repo(1, { empty: false })]);
    renderCard(BASE);
    mockLinkError('GITHUB_REPO_NOT_EMPTY', 'repo-1 already has files.', { files: ['README.md'] });
    await userEvent.click(await screen.findByRole('radio', { name: /repo-1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Push to this repository' }));
    const alert = await screen.findByRole('alert');
    await userEvent.click(within(alert).getByRole('button', { name: 'Create a new one instead' }));
    expect(screen.getByLabelText('Repository name')).toBeInTheDocument();
  });

  it('tries again when GitHub is busy', async () => {
    renderCard(BASE);
    let attempts = 0;
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/link`), () => {
        attempts += 1;
        return githubError(
          'GITHUB_FAILED',
          "GitHub isn't answering. Try again in a minute.",
          undefined,
          502,
        );
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Create and push' }));
    const alert = await screen.findByRole('alert');
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(attempts).toBe(2));
  });
});

describe('GitHubPanel repo list (GC4)', () => {
  it('tucks away archived repos; repos with files can be picked', async () => {
    mockRepos([repo(1), repo(2, { archived: true }), repo(3, { empty: false })]);
    renderCard(BASE);
    expect(await screen.findByRole('radio', { name: /repo-1/ })).toBeEnabled();
    // Repos that can't be used are tucked away behind one line.
    expect(screen.queryByRole('radio', { name: /repo-2/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('radio', { name: /repo-1/ })).toHaveAccessibleName(/Empty/);
    expect(screen.getByRole('radio', { name: /repo-2/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /repo-2/ })).toHaveAccessibleName(/Archived/);
    expect(screen.getByRole('radio', { name: /repo-3/ })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /repo-3/ })).toHaveAccessibleName(/Has files/);
    // Everything on GitHub: a new repository is the default.
    expect(screen.getByRole('radio', { name: 'New private repository' })).toBeChecked();
    expect(screen.queryByLabelText('Search repositories')).not.toBeInTheDocument();
    expect(screen.queryByText(/Don't see it/)).not.toBeInTheDocument();
  });

  it('picks the repo chosen on GitHub ("Only select repositories"), an empty one first', async () => {
    mockRepos([repo(1, { empty: false }), repo(2)]);
    renderCard({ ...BASE, installations: [{ ...INSTALLATION, repositorySelection: 'selected' }] });
    expect(await screen.findByRole('radio', { name: /repo-2/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Push to this repository' })).toBeEnabled();
  });

  it('picks the only repo chosen on GitHub even with files (its own earlier push)', async () => {
    mockRepos([repo(1, { empty: false })]);
    renderCard({ ...BASE, installations: [{ ...INSTALLATION, repositorySelection: 'selected' }] });
    expect(await screen.findByRole('radio', { name: /repo-1/ })).toBeChecked();
  });

  it('searches long lists, says when it stops at 300 and links to the app settings', async () => {
    mockRepos(Array.from({ length: 300 }, (_, index) => repo(index + 1)));
    renderCard({
      ...BASE,
      installations: [{ ...INSTALLATION, repositorySelection: 'selected' }],
    });
    await userEvent.type(await screen.findByLabelText('Search repositories'), 'repo-250');
    expect(screen.getAllByRole('radio', { name: /^repo-/ })).toHaveLength(1);
    expect(screen.getByText('Showing the 300 most recent.')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: "Don't see it? Add it to the app on GitHub" }),
    ).toHaveAttribute('href', INSTALLATION.settingsUrl);
  });
});

describe('GitHubPanel linked (GC5)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pushes when all is well', async () => {
    renderCard({ ...BASE, link: LINK });
    let pushed = false;
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/push`), () => {
        pushed = true;
        return HttpResponse.json({ ...BASE, link: { ...LINK, pending: true } });
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(pushed).toBe(true));
  });

  it('installs again when the app was removed', async () => {
    renderCard({
      ...BASE,
      installations: [],
      link: {
        ...LINK,
        status: 'disconnected',
        errorCode: 'app_removed',
        lastError: 'The app was removed from this GitHub account.',
      },
    });
    expect(
      await screen.findByText('The app was removed from this GitHub account.'),
    ).toBeInTheDocument();
    const bodies = mockConnect();
    stubLocation();
    await userEvent.click(screen.getByRole('button', { name: 'Install again' }));
    await waitFor(() =>
      expect(bodies).toEqual([{ projectId: project.id, mode: 'install', returnTo: 'code' }]),
    );
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
  });

  it('sends a removed repo to the app settings, with Retry beside it', async () => {
    renderCard({
      ...BASE,
      link: { ...LINK, status: 'disconnected', errorCode: 'repo_removed', lastError: 'x' },
    });
    expect(await screen.findByRole('link', { name: /Add it on GitHub/ })).toHaveAttribute(
      'href',
      INSTALLATION.settingsUrl,
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('unlinks a deleted repo so another can be picked', async () => {
    let unlinked = false;
    server.use(
      http.delete(STATE_URL, () => {
        unlinked = true;
        return HttpResponse.json(BASE);
      }),
    );
    renderCard({
      ...BASE,
      link: { ...LINK, status: 'disconnected', errorCode: 'repo_deleted', lastError: 'x' },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Pick another' }));
    expect(await screen.findByRole('button', { name: 'Create and push' })).toBeInTheDocument();
    expect(unlinked).toBe(true);
  });

  it('retries a push GitHub blocked for a secret', async () => {
    renderCard({
      ...BASE,
      link: {
        ...LINK,
        status: 'error',
        errorCode: 'secret_blocked',
        lastError:
          'GitHub blocked a push because src/config.ts looks like it contains a secret key.',
      },
    });
    expect(await screen.findByText(/looks like it contains a secret key/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('names the files a public push waits for, and pushes anyway (CE1.19)', async () => {
    const files = ['src/a.ts', 'src/b.ts', 'src/c.ts'];
    const key = 'a'.repeat(64);
    const held: GitHubLinkDto = {
      ...LINK,
      private: false,
      status: 'error',
      errorCode: 'public_secret',
      lastError: 'This repository is public, and src/a.ts and 2 more files look like secrets.',
      hold: { kind: 'public_secret', key, files },
    };
    renderCard({ ...BASE, link: held });
    const list = await screen.findByRole('list', { name: /look like they contain a secret key/ });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(files);
    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    const bodies: unknown[] = [];
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/push-anyway`), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...BASE, link: { ...LINK, private: false, pending: true } });
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Push anyway' }));
    await waitFor(() => expect(bodies).toEqual([{ key }]));
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeInTheDocument();
  });

  it('shows what is held now when the code changed since (CE1.19)', async () => {
    const key = 'b'.repeat(64);
    renderCard({
      ...BASE,
      link: {
        ...LINK,
        private: false,
        status: 'error',
        errorCode: 'public_secret',
        lastError: 'x',
        hold: { kind: 'public_secret', key, files: ['src/a.ts'] },
      },
    });
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/push-anyway`), () =>
        githubError('GITHUB_HOLD_CHANGED', 'Your code changed since. Look at the files again.'),
      ),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Push anyway' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your code changed since');
  });

  it('keeps a plan-paused link in view under the plan line (GC6.5)', async () => {
    renderCard({
      ...BASE,
      allowed: false,
      link: { ...LINK, status: 'paused', errorCode: 'plan', lastError: 'Comes with a plan.' },
    });
    expect(await screen.findByText('Comes with Starter')).toBeInTheDocument();
    expect(screen.getByText('sam/crystal-clear-pools')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
  });

  it('shows a failed push inline, not only as a toast', async () => {
    renderCard({ ...BASE, link: LINK });
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/push`), () =>
        githubError('GITHUB_NOT_CONNECTED', 'Connect your GitHub account again.'),
      ),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Connect your GitHub account again.');
    expect(within(alert).getByRole('button', { name: 'Connect GitHub' })).toBeInTheDocument();
  });
});

describe('GitHubPanel pulls (GC11)', () => {
  const SHA = 'c'.repeat(40);
  const commit = {
    sha: SHA,
    url: `https://github.com/sam/crystal-clear-pools/commit/${SHA}`,
    message: 'Fix the phone number',
    author: 'ben',
  };
  const held = (hold: GitHubHoldDto, lastError: string): GitHubProjectDto => ({
    ...BASE,
    link: { ...LINK, status: 'error', errorCode: hold.kind, lastError, hold },
  });
  /** Records the answers sent; the card then shows the link syncing. */
  function mockResolve() {
    const bodies: unknown[] = [];
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/resolve`), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...BASE, link: { ...LINK, pending: true } });
      }),
    );
    return bodies;
  }

  it('says when it pushed and pulled, and what came in', async () => {
    renderCard({
      ...BASE,
      link: {
        ...LINK,
        lastPushedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        lastPull: {
          at: new Date(Date.now() - 5 * 60_000).toISOString(),
          commits: [commit],
          total: 3,
          files: ['src/Layout.tsx'],
          ignored: [{ path: 'package.json', reason: "changes to it aren't kept" }],
          secretFiles: ['src/Layout.tsx'],
          versionId: 'v1',
        },
      },
    });
    expect(await screen.findByText(/^Pushed /)).toBeInTheDocument();
    expect(screen.getByText(/^Pulled /)).toBeInTheDocument();
    // A key that came in is said without opening anything.
    expect(screen.getByText(/looks like it contains a secret key/)).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: /3 commits came in, 1 file changed/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: commit.message })).toHaveAttribute('href', commit.url);
    expect(screen.getByText('and 2 more')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Ignored files' })).getByRole('listitem'),
    ).toHaveTextContent("package.json: changes to it aren't kept");
    expect(
      screen.getByText(/Commits pushed to main come back into your draft/),
    ).toBeInTheDocument();
  });

  const conflict: GitHubHoldDto = {
    kind: 'conflict',
    headSha: SHA,
    files: [
      { path: 'src/a.tsx', change: 'both' },
      { path: 'src/b.tsx', change: 'deleted_here' },
    ],
  };

  it('asks for a side per file, and sends them once every file has one', async () => {
    renderCard(held(conflict, 'src/a.tsx and 1 more file changed both here and on GitHub.'));
    const bodies = mockResolve();
    const send = await screen.findByRole('button', { name: 'Sync with these' });
    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    expect(send).toBeDisabled();
    await userEvent.click(file('src/a.tsx').getByRole('radio', { name: "Use GitHub's version" }));
    expect(send).toBeDisabled();
    await userEvent.click(
      file('src/b.tsx').getByRole('radio', { name: `Keep ${PRODUCT_NAME}'s version` }),
    );
    await userEvent.click(send);
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: 'conflict', headSha: SHA, files: { 'src/a.tsx': 'github', 'src/b.tsx': 'ours' } },
      ]),
    );
    expect(await screen.findByText('Syncing')).toBeInTheDocument();
  });

  it('takes one side for all files', async () => {
    renderCard(held(conflict, 'x'));
    const bodies = mockResolve();
    await userEvent.click(
      await screen.findByRole('button', { name: "Use GitHub's version for all" }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sync with these' }));
    await waitFor(() =>
      expect(bodies).toMatchObject([{ files: { 'src/a.tsx': 'github', 'src/b.tsx': 'github' } }]),
    );
  });

  it('names the commit, file and line that stop a pull, and replaces only after asking', async () => {
    const hold: GitHubHoldDto = {
      kind: 'pull_blocked',
      headSha: SHA,
      commit,
      file: 'src/a.tsx',
      line: 12,
      message: 'A closing tag is missing.',
    };
    renderCard(held(hold, "The latest work on GitHub can't come in yet."));
    const bodies = mockResolve();
    expect(await screen.findByText('src/a.tsx, line 12')).toBeInTheDocument();
    expect(screen.getByText('A closing tag is missing.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: commit.message })).toHaveAttribute('href', commit.url);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: `Replace with ${PRODUCT_NAME}'s version` }),
    );
    expect(bodies).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(bodies).toEqual([{ kind: 'replace', headSha: SHA }]));
  });

  it('lets a commit that opens data in only with a yes', async () => {
    const key = 'e'.repeat(64);
    const details = ['Anyone can now see: Orders.'];
    renderCard(held({ kind: 'access_confirm', headSha: SHA, key, details }, 'x'));
    const bodies = mockResolve();
    expect(await screen.findByText(details[0]!)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Let it in' }));
    await waitFor(() => expect(bodies).toEqual([{ kind: 'access', key }]));
  });

  it('an answer that came too late is said, and the card asks again', async () => {
    renderCard(held(conflict, 'x'));
    server.use(
      http.post(apiUrl(`/projects/${project.id}/github/resolve`), () =>
        githubError('GITHUB_HOLD_CHANGED', 'Something changed since. Look at it again.'),
      ),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: `Keep ${PRODUCT_NAME}'s version for all` }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sync with these' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something changed since');
  });
});
