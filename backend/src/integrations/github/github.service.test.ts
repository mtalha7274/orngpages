import { GITHUB_ERROR, PRODUCT_NAME } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import type { ProjectEntity } from '../../database/entities';
import { FakeRedis, FakeRequestError, mockFn } from './fake-github.test-helper';
import { VERSION_TRAILER } from './commit-message';
import { GitHubService } from './github.service';
import { GitHubStateStore } from './github-tokens.service';
import { GitHubUserCache } from './github-user-cache';

type Route = (params: Record<string, unknown>) => unknown;

interface InstallationJson {
  id: number;
  account: { id?: number; login: string; type: string };
  repository_selection?: 'all' | 'selected';
  suspended_at?: string | null;
}

interface StoredRow {
  userId: string;
  installationId: number;
  accountLogin: string;
  accountType: 'User' | 'Organization';
  suspendedAt: Date | null;
}

interface Setup {
  userInstallations?: InstallationJson[];
  repos?: Record<string, unknown>[];
  /** Extra routes for the user's token: return the data, or throw. */
  routes?: Record<string, Route>;
  stored?: Omit<StoredRow, 'userId'>[];
  connected?: boolean;
}

/** An Octokit-style error with GitHub's `errors` list or headers. */
function githubFailure(
  status: number,
  message: string,
  extra: { errors?: unknown[]; headers?: Record<string, string> } = {},
) {
  return Object.assign(new FakeRequestError(status, message), {
    response: { data: { message, errors: extra.errors }, headers: extra.headers ?? {} },
  });
}

const ANA: InstallationJson = {
  id: 11,
  account: { id: 7, login: 'ana', type: 'User' },
  repository_selection: 'all',
};
const ACME: InstallationJson = {
  id: 20,
  account: { id: 99, login: 'acme', type: 'Organization' },
  repository_selection: 'all',
};

function setup(options: Setup = {}) {
  const redis = new FakeRedis();
  const states = new GitHubStateStore(redis as never);
  const userCache = new GitHubUserCache(redis as never);
  const world = {
    installations: options.userInstallations ?? [ANA],
    installationsError: null as unknown,
    repos: options.repos ?? [],
    reposError: null as unknown,
  };
  const routes: Record<string, Route> = {
    'GET /user': () => ({ id: 7, login: 'ana' }),
    'GET /repos/{owner}/{repo}/commits': () => {
      throw new FakeRequestError(409, 'Git Repository is empty.');
    },
    'GET /user/orgs': () => [],
    'GET /user/memberships/orgs/{org}': () => ({ state: 'active', role: 'member' }),
    'POST /user/repos': (params) =>
      repoJson({ name: params.name, full_name: `ana/${String(params.name)}` }),
    'POST /orgs/{org}/repos': (params) =>
      repoJson({ name: params.name, full_name: `${String(params.org)}/${String(params.name)}` }),
    'PUT /user/installations/{installation_id}/repositories/{repository_id}': () => ({}),
    ...options.routes,
  };
  const userRequest = mockFn(
    async (
      route: string,
      params: Record<string, unknown> = {},
    ): Promise<{ status: number; data: unknown }> => {
      const handler = routes[route];
      if (!handler) throw new FakeRequestError(404, route);
      return { status: 200, data: await handler(params) };
    },
  );
  const paginate = Object.assign(
    mockFn(async () => {
      if (world.installationsError) throw world.installationsError;
      return world.installations;
    }),
    {
      iterator: async function* () {
        if (world.reposError) throw world.reposError;
        yield { data: world.repos };
      },
    },
  );
  const app = {
    available: true,
    exchangeCode: mockFn(async () => ({
      accessToken: 'ghu_x',
      accessExpiresAt: null,
      refreshToken: null,
      refreshExpiresAt: null,
    })),
    revokeGrant: mockFn(async () => undefined),
    userRequest: mockFn(() => ({ request: userRequest, octokit: { paginate } })),
    installUrl: (state: string) => `https://github.com/apps/x/installations/new?state=${state}`,
    authorizeUrl: (state: string) => `https://github.com/login/oauth/authorize?state=${state}`,
  };
  let tokenRow: { githubLogin: string } | null =
    options.connected === false ? null : { githubLogin: 'ana' };
  const tokens = {
    save: mockFn(async () => {
      tokenRow = { githubLogin: 'ana' };
    }),
    find: mockFn(async () => tokenRow),
    rename: mockFn(),
    remove: mockFn(async () => {
      tokenRow = null;
    }),
    accessToken: mockFn(async () =>
      tokenRow ? { token: 'ghu_x', githubUserId: 7, login: 'ana' } : null,
    ),
  };
  const queue = { push: mockFn(), pending: mockFn(async () => false) };
  const entitlements = { currentPlan: mockFn(async () => 'starter') };
  const linkStates = {
    installationRemoved: mockFn(async (_id: number, _userId?: string) => 1),
    installationSuspended: mockFn(async (_id: number, _userId?: string) => 1),
    installationUnsuspended: mockFn(async (_id: number, _userId?: string) => 0),
    installationsListed: mockFn(async (_userId: string, _list: unknown[]) => 0),
  };
  let rows: StoredRow[] = (options.stored ?? []).map((row) =>
    Object.assign({ userId: 'user-a' }, row),
  );
  const upsert = mockFn((_row: unknown) => undefined);
  const matches = (row: StoredRow, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => {
      const operator = value as { value?: unknown } | null;
      if (operator && typeof operator === 'object' && Array.isArray(operator.value)) {
        return operator.value.includes(row[key as keyof StoredRow]);
      }
      return row[key as keyof StoredRow] === value;
    });
  const installations = {
    upsert,
    createQueryBuilder: () => {
      let row: StoredRow;
      const builder = {
        insert: () => builder,
        values: (value: StoredRow) => ((row = value), builder),
        orUpdate: () => builder,
        execute: async () => {
          upsert(row);
          rows = [
            ...rows.filter(
              (item) => !(item.userId === row.userId && item.installationId === row.installationId),
            ),
            row,
          ];
        },
      };
      return builder;
    },
    find: mockFn(async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((row) => matches(row, where)),
    ),
    findOne: mockFn(
      async ({ where }: { where: Record<string, unknown> }) =>
        rows.find((row) => matches(row, where)) ?? null,
    ),
    delete: mockFn(async (where: Record<string, unknown>) => {
      rows = rows.filter((row) => !matches(row, where));
    }),
  };
  const links = {
    findOne: mockFn(async () => null),
    save: mockFn(),
    create: mockFn((row: unknown) => row),
    delete: mockFn(),
    update: mockFn(),
  };
  const projects = {
    findOne: mockFn(async ({ where }: { where: { id: string; userId: string } }) =>
      where.userId === 'user-a' ? { id: where.id, userId: 'user-a' } : null,
    ),
  };
  // A commit's version trailer is this project's when the version is listed here (GC0.3 relinking).
  const ownVersions = new Set<string>();
  const versions = {
    ownVersions,
    exists: mockFn(async ({ where }: { where: { id: string } }) => ownVersions.has(where.id)),
  };
  const service = new GitHubService(
    app as never,
    tokens as never,
    states,
    queue as never,
    entitlements as never,
    linkStates as never,
    userCache,
    installations as never,
    links as never,
    projects as never,
    versions as never,
  );
  return {
    service,
    versions,
    states,
    app,
    tokens,
    installations,
    links,
    queue,
    userRequest,
    paginate,
    linkStates,
    world,
    rows: () => rows,
  };
}

const PROJECT = '0190f0e4-7c39-7cc3-8f43-3b1c1b2a0d11';
const project = { id: PROJECT, userId: 'user-a' } as ProjectEntity;

function repoJson(overrides: Record<string, unknown>) {
  return {
    id: 5,
    name: 'site',
    full_name: 'org/site',
    private: true,
    default_branch: 'main',
    size: 0,
    archived: false,
    owner: {
      login: (typeof overrides.full_name === 'string' ? overrides.full_name : 'org/site').split(
        '/',
      )[0],
    },
    permissions: { push: true },
    ...overrides,
  };
}

describe('GitHub connect (CE5.2, CE8.7, GC2)', () => {
  it('stores nothing without a state', async () => {
    const { service, tokens, installations, app } = setup();
    await expect(
      service.callback('user-a', { code: 'c', installationId: 11, setupAction: 'install' }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_STATE_INVALID' } });
    expect(app.exchangeCode).not.toHaveBeenCalled();
    expect(tokens.save).not.toHaveBeenCalled();
    expect(installations.upsert).not.toHaveBeenCalled();
  });

  it('reads the installations in place when already connected (auto), whatever the throttle', async () => {
    const { service, installations, paginate } = setup();
    await service.state('user-a', project);
    await expect(service.connect('user-a', { projectId: PROJECT })).resolves.toEqual({
      url: null,
    });
    // Once for the card, once more for the explicit Check again.
    expect(paginate).toHaveBeenCalledTimes(2);
    expect(installations.upsert.mock.calls[0]![0]).toMatchObject({ installationId: 11 });
  });

  it('accepts a state once only', async () => {
    const { service, tokens } = setup();
    const { url } = await service.connect('user-a', { projectId: PROJECT, mode: 'install' });
    const state = new URL(url!).searchParams.get('state')!;
    await expect(
      service.callback('user-a', { code: 'c', state, installationId: 11, setupAction: 'install' }),
    ).resolves.toEqual({ result: 'connected', projectId: PROJECT, returnTo: 'code' });
    tokens.save.mockClear();
    await expect(
      service.callback('user-a', { code: 'c', state, installationId: 11, setupAction: 'install' }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_STATE_INVALID' } });
    expect(tokens.save).not.toHaveBeenCalled();
  });

  it('comes back to where the connect started (GC2.3)', async () => {
    const { service } = setup();
    const { url } = await service.connect('user-a', {
      projectId: PROJECT,
      mode: 'install',
      returnTo: 'settings',
    });
    const state = new URL(url!).searchParams.get('state')!;
    await expect(
      service.callback('user-a', { code: 'c', state, installationId: 11, setupAction: 'install' }),
    ).resolves.toMatchObject({ result: 'connected', returnTo: 'settings' });
  });

  it("refuses another user's state", async () => {
    const { service, tokens, states } = setup();
    const state = await states.create({ userId: 'user-b', projectId: PROJECT });
    await expect(
      service.callback('user-a', { code: 'c', state, installationId: 11 }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_STATE_INVALID' } });
    expect(tokens.save).not.toHaveBeenCalled();
  });

  it('refuses an installation id the user cannot reach', async () => {
    const { service, states, installations } = setup();
    const state = await states.create({ userId: 'user-a', projectId: PROJECT });
    await expect(
      service.callback('user-a', { code: 'c', state, installationId: 999, setupAction: 'install' }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_INSTALLATION_NOT_YOURS' } });
    // Only the user's own installations were recorded.
    expect(installations.upsert).toHaveBeenCalledTimes(1);
    expect(installations.upsert.mock.calls[0]![0]).toMatchObject({ installationId: 11 });
  });

  it('waits for an organisation to approve, and lists the wait (GC2.2)', async () => {
    const { service, states } = setup({
      routes: { 'GET /user/orgs': () => [{ login: 'ana' }, { login: 'acme' }] },
    });
    const state = await states.create({ userId: 'user-a', projectId: PROJECT });
    await expect(
      service.callback('user-a', { code: 'c', state, setupAction: 'request' }),
    ).resolves.toEqual({ result: 'pending_approval', projectId: PROJECT, returnTo: 'code' });
    const card = await service.state('user-a', project);
    expect(card.pendingApprovals).toEqual([
      { accountLogin: 'acme', requestedAt: expect.any(String) },
    ]);
  });

  it('clears the wait once the organisation install shows up', async () => {
    const { service, states, world } = setup();
    const state = await states.create({ userId: 'user-a', projectId: PROJECT });
    await service.callback('user-a', { code: 'c', state, setupAction: 'request' });
    world.installations = [ANA, ACME];
    await service.connect('user-a', { projectId: PROJECT });
    expect((await service.state('user-a', project)).pendingApprovals).toEqual([]);
  });
});

describe('GitHub card checks with GitHub (GC1.1 to GC1.3)', () => {
  it('drops installations GitHub no longer lists and pauses their links', async () => {
    const { service, linkStates, rows } = setup({
      stored: [
        { installationId: 11, accountLogin: 'ana', accountType: 'User', suspendedAt: null },
        {
          installationId: 20,
          accountLogin: 'acme',
          accountType: 'Organization',
          suspendedAt: null,
        },
      ],
    });
    const card = await service.state('user-a', project);
    expect(card.installations.map((item) => item.id)).toEqual([11]);
    expect(rows().map((row) => row.installationId)).toEqual([11]);
    expect(linkStates.installationRemoved).toHaveBeenCalledWith(20, 'user-a');
  });

  it('asks GitHub at most once a minute', async () => {
    const { service, paginate } = setup();
    await service.state('user-a', project);
    await service.state('user-a', project);
    expect(paginate).toHaveBeenCalledTimes(1);
  });

  it('pauses links of a suspended installation and hides it', async () => {
    const { service, linkStates } = setup({
      userInstallations: [ANA, { ...ACME, suspended_at: '2026-11-05T10:00:00Z' }],
    });
    const card = await service.state('user-a', project);
    expect(card.installations.map((item) => item.id)).toEqual([11]);
    expect(linkStates.installationSuspended).toHaveBeenCalledWith(20, 'user-a');
  });

  it('shows the repo access and the settings page of each installation', async () => {
    const { service } = setup({
      userInstallations: [ANA, { ...ACME, repository_selection: 'selected' }],
    });
    const card = await service.state('user-a', project);
    expect(card.installations).toEqual([
      expect.objectContaining({
        id: 11,
        repositorySelection: 'all',
        settingsUrl: 'https://github.com/settings/installations/11',
      }),
      expect.objectContaining({
        id: 20,
        repositorySelection: 'selected',
        settingsUrl: 'https://github.com/organizations/acme/settings/installations/20',
      }),
    ]);
  });

  it('keeps the stored rows when GitHub is down', async () => {
    const { service, world } = setup({
      stored: [{ installationId: 11, accountLogin: 'ana', accountType: 'User', suspendedAt: null }],
    });
    world.installationsError = new FakeRequestError(502, 'Bad Gateway');
    const card = await service.state('user-a', project);
    expect(card.installations.map((item) => item.id)).toEqual([11]);
  });

  it('forgets a revoked authorisation (401), so the card shows Connect', async () => {
    const { service, world, tokens } = setup({
      stored: [{ installationId: 11, accountLogin: 'ana', accountType: 'User', suspendedAt: null }],
    });
    world.installationsError = new FakeRequestError(401, 'Bad credentials');
    const card = await service.state('user-a', project);
    expect(tokens.remove).toHaveBeenCalledWith('user-a');
    expect(card).toMatchObject({ connected: false, installations: [] });
  });

  it('forgets the sign-in on request; links stay (GC6.2)', async () => {
    const { service, app, tokens, rows, links } = setup({
      stored: [{ installationId: 11, accountLogin: 'ana', accountType: 'User', suspendedAt: null }],
    });
    await service.forget('user-a');
    expect(app.revokeGrant).toHaveBeenCalledWith('ghu_x');
    expect(tokens.remove).toHaveBeenCalledWith('user-a');
    expect(rows()).toEqual([]);
    expect(links.delete).not.toHaveBeenCalled();
  });
});

const create = (name = 'site') => ({ name, private: true });

describe('Creating a repo tells failures apart (GC3.1)', () => {
  it('an installation GitHub no longer lists: Install again', async () => {
    const { service, links } = setup({
      stored: [
        {
          installationId: 20,
          accountLogin: 'acme',
          accountType: 'Organization',
          suspendedAt: null,
        },
      ],
    });
    await expect(
      service.link('user-a', project, { installationId: 20, create: create() }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: GITHUB_ERROR.INSTALLATION_GONE, details: { account: 'acme' } },
    });
    expect(links.save).not.toHaveBeenCalled();
  });

  it('401: connect again (never a 401 to the browser)', async () => {
    const { service, tokens } = setup({
      routes: {
        'POST /user/repos': () => {
          throw new FakeRequestError(401, 'Bad credentials');
        },
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 11, create: create() }),
    ).rejects.toMatchObject({ status: 409, response: { code: GITHUB_ERROR.NOT_CONNECTED } });
    expect(tokens.remove).toHaveBeenCalledWith('user-a');
  });

  it('403 "Resource not accessible by integration": approve the new permissions', async () => {
    const { service } = setup({
      routes: {
        'POST /user/repos': () => {
          throw new FakeRequestError(403, 'Resource not accessible by integration');
        },
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 11, create: create() }),
    ).rejects.toMatchObject({
      response: {
        code: GITHUB_ERROR.PERMISSIONS_OUTDATED,
        details: { url: 'https://github.com/settings/installations/11' },
      },
    });
  });

  it('403 on an organisation: members may not create repos', async () => {
    const { service } = setup({
      userInstallations: [ANA, ACME],
      routes: {
        'POST /orgs/{org}/repos': () => {
          throw new FakeRequestError(403, 'You need admin access to the organization');
        },
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 20, create: create() }),
    ).rejects.toMatchObject({
      response: { code: GITHUB_ERROR.ORG_NO_CREATE, details: { account: 'acme' } },
    });
  });

  it('403 SAML: authorise single sign-on, with GitHub link', async () => {
    const { service } = setup({
      userInstallations: [ANA, ACME],
      routes: {
        'POST /orgs/{org}/repos': () => {
          throw githubFailure(403, 'Resource protected by organization SAML enforcement.', {
            headers: { 'x-github-sso': 'required; url=https://github.com/orgs/acme/sso?x=1' },
          });
        },
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 20, create: create() }),
    ).rejects.toMatchObject({
      response: {
        code: GITHUB_ERROR.SSO_REQUIRED,
        details: { url: 'https://github.com/orgs/acme/sso?x=1' },
      },
    });
  });

  it('422 name exists: tries name-2', async () => {
    const { service, links, userRequest } = setup({
      routes: {
        'POST /user/repos': (params) => {
          if (params.name === 'site') {
            throw githubFailure(422, 'Repository creation failed.', {
              errors: [{ message: 'name already exists on this account' }],
            });
          }
          return repoJson({ id: 6, name: params.name, full_name: `ana/${String(params.name)}` });
        },
        'GET /repos/{owner}/{repo}': () =>
          repoJson({ description: 'Someone else', full_name: 'ana/site' }),
      },
    });
    await service.link('user-a', project, { installationId: 11, create: create() });
    expect(links.save).toHaveBeenCalledWith(
      expect.objectContaining({ repoFullName: 'ana/site-2' }),
    );
    expect(userRequest.mock.calls.filter(([route]) => route === 'POST /user/repos')).toHaveLength(
      2,
    );
  });

  it('reuses our own empty repo from a create that did not finish (GC3.3)', async () => {
    const { service, links, userRequest } = setup({
      routes: {
        'POST /user/repos': () => {
          throw githubFailure(422, 'Repository creation failed.', {
            errors: [{ message: 'name already exists on this account' }],
          });
        },
        'GET /repos/{owner}/{repo}': () =>
          repoJson({
            id: 8,
            full_name: 'ana/site',
            description: `Made with ${PRODUCT_NAME}`,
            created_at: new Date().toISOString(),
          }),
      },
    });
    await service.link('user-a', project, { installationId: 11, create: create() });
    expect(links.save).toHaveBeenCalledWith(expect.objectContaining({ repoId: 8 }));
    expect(userRequest.mock.calls.filter(([route]) => route === 'POST /user/repos')).toHaveLength(
      1,
    );
  });

  it('422 other: GitHub did not accept the name, with its reason', async () => {
    const { service } = setup({
      routes: {
        'POST /user/repos': () => {
          throw githubFailure(422, 'Repository creation failed.', {
            errors: [{ message: 'name is a reserved word' }],
          });
        },
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 11, create: create() }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: GITHUB_ERROR.NAME_INVALID,
        message: "GitHub didn't accept that name: name is a reserved word.",
      },
    });
  });

  it('5xx or a rate limit: GitHub is busy', async () => {
    for (const failure of [
      new FakeRequestError(502, 'Bad Gateway'),
      new FakeRequestError(403, 'API rate limit exceeded for user'),
    ]) {
      const { service } = setup({
        routes: {
          'POST /user/repos': () => {
            throw failure;
          },
        },
      });
      // eslint-disable-next-line no-await-in-loop -- two cases
      await expect(
        service.link('user-a', project, { installationId: 11, create: create() }),
      ).rejects.toMatchObject({ status: 503, response: { code: GITHUB_ERROR.UNAVAILABLE } });
    }
  });

  it('checks organisation membership before creating (GC3.2)', async () => {
    const { service, userRequest } = setup({
      userInstallations: [ANA, ACME],
      routes: {
        'GET /user/memberships/orgs/{org}': () => {
          throw new FakeRequestError(404, 'Not Found');
        },
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 20, create: create() }),
    ).rejects.toMatchObject({ response: { code: GITHUB_ERROR.ORG_NO_CREATE } });
    expect(userRequest.mock.calls.some(([route]) => route === 'POST /orgs/{org}/repos')).toBe(
      false,
    );
  });

  it('a "selected" installation that still cannot see the new repo: add it on GitHub (GC3.4)', async () => {
    const { service, links, userRequest } = setup({
      userInstallations: [{ ...ANA, repository_selection: 'selected' }],
      repos: [],
    });
    await expect(
      service.link('user-a', project, { installationId: 11, create: create() }),
    ).rejects.toMatchObject({
      response: {
        code: GITHUB_ERROR.REPO_NOT_VISIBLE,
        details: { url: 'https://github.com/settings/installations/11' },
      },
    });
    expect(
      userRequest.mock.calls.some(
        ([route]) =>
          route === 'PUT /user/installations/{installation_id}/repositories/{repository_id}',
      ),
    ).toBe(true);
    expect(links.save).not.toHaveBeenCalled();
  });

  it('a "selected" installation that sees the new repo links it', async () => {
    const { service, links } = setup({
      userInstallations: [{ ...ANA, repository_selection: 'selected' }],
      repos: [repoJson({ full_name: 'ana/site' })],
    });
    await service.link('user-a', project, { installationId: 11, create: create() });
    expect(links.save).toHaveBeenCalledWith(expect.objectContaining({ repoId: 5 }));
  });
});

const commit = (message: string) => ({ sha: 'c1', commit: { message, tree: { sha: 'tree-1' } } });

describe('GitHub link an existing repo (CE5.3, GC4)', () => {
  it('refuses a repo the user cannot push to', async () => {
    const { service, links } = setup({ repos: [repoJson({ permissions: { push: false } })] });
    await expect(
      service.link('user-a', project, { installationId: 11, repoId: 5 }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_NO_PUSH_ACCESS' } });
    expect(links.save).not.toHaveBeenCalled();
  });

  it('refuses an installation that is not the user', async () => {
    const { service, links } = setup({ repos: [repoJson({})] });
    await expect(
      service.link('user-a', project, { installationId: 12, repoId: 5 }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_INSTALLATION_NOT_YOURS' } });
    expect(links.save).not.toHaveBeenCalled();
  });

  it('refuses a repo that is not empty, naming its files (GC4.2)', async () => {
    const { service, links } = setup({
      repos: [repoJson({ size: 3 })],
      routes: {
        'GET /repos/{owner}/{repo}/commits': () => [
          { commit: { message: 'Initial commit', tree: { sha: 'tree-1' } } },
        ],
        'GET /repos/{owner}/{repo}/contents/{path}': () => [
          { name: 'README.md' },
          { name: 'LICENSE' },
        ],
      },
    });
    await expect(
      service.link('user-a', project, { installationId: 11, repoId: 5 }),
    ).rejects.toMatchObject({
      response: {
        code: GITHUB_ERROR.REPO_NOT_EMPTY,
        details: { files: ['README.md', 'LICENSE'] },
      },
    });
    expect(links.save).not.toHaveBeenCalled();
  });

  it("relinks this site's own earlier push without asking (GC0.3)", async () => {
    const { service, links, versions } = setup({
      repos: [repoJson({ size: 3 })],
      routes: {
        'GET /repos/{owner}/{repo}/commits': () => [
          {
            commit: {
              message: `Update hero\n\n${VERSION_TRAILER}: 0190f0e4-7c39-7cc3-8f43-3b1c1b2a0d99`,
              tree: { sha: 'tree-1' },
            },
          },
        ],
      },
    });
    versions.ownVersions.add('0190f0e4-7c39-7cc3-8f43-3b1c1b2a0d99');
    await service.link('user-a', project, { installationId: 11, repoId: 5 });
    expect(links.save).toHaveBeenCalledTimes(1);
    expect(links.save.mock.calls[0]![0]).toMatchObject({ lastPushedPaths: [] });
  });

  it('relinks when someone committed on top since: that work is pulled in, not refused (GC10.9)', async () => {
    const id = '0190f0e4-7c39-7cc3-8f43-3b1c1b2a0d99';
    const { service, links, versions } = setup({
      repos: [repoJson({ size: 3 })],
      routes: {
        'GET /repos/{owner}/{repo}/commits': () => [
          commit('Fix the phone number'),
          commit(`Update hero\n\n${VERSION_TRAILER}: ${id}`),
        ],
      },
    });
    versions.ownVersions.add(id);
    await service.link('user-a', project, { installationId: 11, repoId: 5 });
    // No synced commit: the first sync compares with the version pushed last, and takes what's new.
    expect(links.save.mock.calls[0]![0]).toMatchObject({
      lastPushedVersionId: id,
      syncedCommitSha: null,
      lastPushedPaths: [],
    });
  });

  it("replaces another repo's files when asked, keeping .github and history (GC0.3)", async () => {
    const { service, links } = setup({
      repos: [repoJson({ size: 3 })],
      routes: {
        'GET /repos/{owner}/{repo}/commits': () => [
          { sha: 'c1', commit: { message: 'Initial commit', tree: { sha: 'tree-1' } } },
        ],
        'GET /repos/{owner}/{repo}/git/trees/{tree_sha}': () => ({
          tree: [
            { path: 'README.md', type: 'blob' },
            { path: 'src', type: 'tree' },
            { path: 'src/index.js', type: 'blob' },
            { path: '.github/workflows/ci.yml', type: 'blob' },
          ],
        }),
      },
    });
    await service.link('user-a', project, { installationId: 11, repoId: 5, replace: true });
    expect(links.save.mock.calls[0]![0]).toMatchObject({
      lastPushedPaths: ['README.md', 'src/index.js'],
      // What they chose to replace counts as seen.
      syncedCommitSha: 'c1',
    });
  });

  it('refuses an archived repo (GC4.5)', async () => {
    const { service } = setup({ repos: [repoJson({ archived: true })] });
    await expect(
      service.link('user-a', project, { installationId: 11, repoId: 5 }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_REPO_ARCHIVED' } });
  });

  it('a repo the app cannot see: add it on GitHub (GC4.4)', async () => {
    const { service } = setup({ repos: [] });
    await expect(
      service.link('user-a', project, { installationId: 11, repoId: 5 }),
    ).rejects.toMatchObject({ response: { code: GITHUB_ERROR.REPO_NOT_VISIBLE } });
  });

  it('links an empty repo the user can push to and pushes at once', async () => {
    const { service, links, queue } = setup({ repos: [repoJson({})] });
    await service.link('user-a', project, { installationId: 11, repoId: 5 });
    expect(links.save).toHaveBeenCalledWith(
      expect.objectContaining({ repoId: 5, githubLogin: 'ana', status: 'active' }),
    );
    expect(queue.push).toHaveBeenCalledWith(PROJECT, { now: true });
  });

  it('lists repos with archived and empty flags (GC4.1, GC4.5)', async () => {
    const { service } = setup({ repos: [repoJson({ archived: true, size: 4 })] });
    await expect(service.repos('user-a', 11)).resolves.toEqual([
      expect.objectContaining({ id: 5, archived: true, empty: false, canPush: true }),
    ]);
  });

  it('a repo list on an installation GitHub drops (404): Install again (GC1.4)', async () => {
    const { service, world } = setup();
    world.reposError = new FakeRequestError(404, 'Not Found');
    await expect(service.repos('user-a', 11)).rejects.toMatchObject({
      response: { code: GITHUB_ERROR.INSTALLATION_GONE, details: { account: 'ana' } },
    });
  });
});

describe('Push anyway (CE1.19)', () => {
  const KEY = 'a'.repeat(64);
  const held = {
    id: 'link-1',
    projectId: PROJECT,
    userId: 'user-a',
    repoFullName: 'ana/site',
    status: 'error',
    errorCode: 'public_secret',
    hold: { kind: 'public_secret', key: KEY, files: ['src/a.ts'], findings: ['hash-2'] },
    confirmedSecrets: ['hash-1'],
  };

  it('allows exactly the findings shown and pushes at once', async () => {
    const { service, links, queue } = setup();
    links.findOne.mockResolvedValue(held as never);
    const state = await service.pushAnyway('user-a', project, { key: KEY });
    expect(links.update).toHaveBeenCalledWith('link-1', {
      confirmedSecrets: ['hash-1', 'hash-2'],
    });
    expect(queue.push).toHaveBeenCalledWith(PROJECT, { now: true });
    // The card gets the files and the key to answer with, never the findings.
    expect(state.link?.hold).toEqual({ kind: 'public_secret', key: KEY, files: ['src/a.ts'] });
  });

  it('refuses a yes to something else than what is held', async () => {
    const { service, links, queue } = setup();
    links.findOne.mockResolvedValue(held as never);
    await expect(
      service.pushAnyway('user-a', project, { key: 'b'.repeat(64) }),
    ).rejects.toMatchObject({ response: { code: GITHUB_ERROR.HOLD_CHANGED } });
    links.findOne.mockResolvedValue({ ...held, hold: null } as never);
    await expect(service.pushAnyway('user-a', project, { key: KEY })).rejects.toMatchObject({
      response: { code: GITHUB_ERROR.HOLD_CHANGED },
    });
    expect(links.update).not.toHaveBeenCalled();
    expect(queue.push).not.toHaveBeenCalled();
  });

  it('a link to another repo starts with nothing allowed', async () => {
    const { service, links } = setup({ repos: [repoJson({ private: false })] });
    await service.link('user-a', project, { installationId: 11, repoId: 5 });
    expect(links.save).toHaveBeenCalledWith(
      expect.objectContaining({ hold: null, confirmedSecrets: [] }),
    );
  });
});

const SHA = 'c'.repeat(40);
const linked = {
  id: 'link-1',
  projectId: PROJECT,
  userId: 'user-a',
  repoFullName: 'ana/site',
  defaultBranch: 'main',
  installationId: 11,
  repoId: 5,
  status: 'active',
  errorCode: null,
  hold: null,
  decision: null,
  confirmedSecrets: [],
  syncedCommitSha: 'a'.repeat(40),
  pendingPush: null,
  lastPull: null,
};

describe('Opening the card looks for new commits (GC10.1)', () => {
  function withBranchAt(sha: string | Error, link: Record<string, unknown> = {}) {
    const world = setup();
    world.links.findOne.mockResolvedValue({ ...linked, ...link } as never);
    const request = mockFn(async () => {
      if (sha instanceof Error) throw sha;
      return { status: 200, data: { object: { sha } } };
    });
    Object.assign(world.app, { repoRequest: mockFn(async () => request) });
    return { ...world, request };
  }

  it('queues a sync for a commit it has not seen, at most one look a minute', async () => {
    const { service, queue, request } = withBranchAt(SHA);
    expect((await service.state('user-a', project)).link?.pending).toBe(true);
    await service.state('user-a', project);
    expect(request).toHaveBeenCalledTimes(1);
    expect(queue.push).toHaveBeenCalledTimes(1);
    expect(queue.push).toHaveBeenCalledWith(PROJECT, { now: true });
  });

  it('a branch we know, a commit already asked about, or GitHub down: nothing', async () => {
    const hold = { kind: 'pull_blocked', headSha: SHA, commit: null, file: null, line: null };
    for (const [sha, link] of [
      [SHA, { syncedCommitSha: SHA }],
      [SHA, { pendingPush: { sha: SHA } }],
      [SHA, { status: 'error', errorCode: 'pull_blocked', hold }],
      [new FakeRequestError(502, 'Bad Gateway'), {}],
    ] as const) {
      const { service, queue } = withBranchAt(sha, link);
      // eslint-disable-next-line no-await-in-loop -- one case at a time
      expect((await service.state('user-a', project)).link?.pending).toBe(false);
      expect(queue.push).not.toHaveBeenCalled();
    }
  });

  it('a paused link is not looked at', async () => {
    const { service, request } = withBranchAt(SHA, { status: 'paused', errorCode: 'plan' });
    await service.state('user-a', project);
    expect(request).not.toHaveBeenCalled();
  });
});

describe('Answering what a pull waits for (GC10.5 to GC10.7)', () => {
  const conflict = {
    kind: 'conflict',
    headSha: SHA,
    files: [
      { path: 'src/a.tsx', change: 'both', ours: 'o1', theirs: 't1' },
      { path: 'src/b.tsx', change: 'deleted_here', ours: null, theirs: 't2' },
    ],
  };
  const answer = async (hold: unknown, body: unknown, decision: unknown = null) => {
    const world = setup();
    world.links.findOne.mockResolvedValue({
      ...linked,
      status: 'error',
      errorCode: 'conflict',
      hold,
      decision,
    } as never);
    const state = world.service.resolve('user-a', project, body as never);
    return { ...world, state };
  };
  const files = { 'src/a.tsx': 'github', 'src/b.tsx': 'ours' };

  it('a choice for every file is stored with the version of ours they saw, and synced at once', async () => {
    const { links, queue, state } = await answer(conflict, {
      kind: 'conflict',
      headSha: SHA,
      files: { ...files, 'src/not-asked.tsx': 'github' },
    });
    // The card gets paths only, no content ids.
    expect((await state).link?.hold).toEqual({
      kind: 'conflict',
      headSha: SHA,
      files: [
        { path: 'src/a.tsx', change: 'both' },
        { path: 'src/b.tsx', change: 'deleted_here' },
      ],
    });
    expect(links.update).toHaveBeenCalledWith('link-1', {
      decision: {
        headSha: SHA,
        files: {
          'src/a.tsx': { choice: 'github', ours: 'o1' },
          'src/b.tsx': { choice: 'ours', ours: null },
        },
      },
    });
    expect(queue.push).toHaveBeenCalledWith(PROJECT, { now: true });
  });

  it('another commit, a missing file or an answer to something else is refused', async () => {
    const access = { kind: 'access_confirm', headSha: SHA, key: 'k'.repeat(64), details: [] };
    for (const [hold, body] of [
      [conflict, { kind: 'conflict', headSha: 'd'.repeat(40), files }],
      [conflict, { kind: 'conflict', headSha: SHA, files: { 'src/a.tsx': 'github' } }],
      [conflict, { kind: 'access', key: 'k'.repeat(64) }],
      [conflict, { kind: 'replace', headSha: 'd'.repeat(40) }],
      [access, { kind: 'access', key: 'x'.repeat(64) }],
      [null, { kind: 'replace', headSha: SHA }],
      [
        { kind: 'public_secret', key: SHA, files: [] },
        { kind: 'replace', headSha: SHA },
      ],
    ]) {
      // eslint-disable-next-line no-await-in-loop -- one case at a time
      const { links, queue, state } = await answer(hold, body);
      // eslint-disable-next-line no-await-in-loop -- as above
      await expect(state).rejects.toMatchObject({ response: { code: GITHUB_ERROR.HOLD_CHANGED } });
      expect(links.update).not.toHaveBeenCalled();
      expect(queue.push).not.toHaveBeenCalled();
    }
  });

  it('answers to the same commit add up; one to an older commit is dropped', async () => {
    const access = { kind: 'access_confirm', headSha: SHA, key: 'e'.repeat(64), details: [] };
    const body = { kind: 'access', key: 'e'.repeat(64) };
    const chosen = { 'src/a.tsx': { choice: 'github', ours: 'o1' } };
    const same = await answer(access, body, { headSha: SHA, files: chosen });
    await same.state;
    expect(same.links.update).toHaveBeenCalledWith('link-1', {
      decision: { headSha: SHA, files: chosen, accessKey: body.key },
    });
    const older = await answer(access, body, { headSha: 'd'.repeat(40), files: chosen });
    await older.state;
    expect(older.links.update).toHaveBeenCalledWith('link-1', {
      decision: { headSha: SHA, accessKey: body.key },
    });
  });
});
