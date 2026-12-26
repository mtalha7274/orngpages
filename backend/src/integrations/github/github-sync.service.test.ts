import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeGitHub, FakeRedis, FakeRequestError, mockFn } from './fake-github.test-helper';
import { GitHubSyncService } from './github-sync.service';
import { GitHubPushError } from './errors';
import { GitHubLinkStates } from './link-states';
import { GitHubUserCache } from './github-user-cache';
import { GitHubWebhookService, toWebhookJob, verifySignature } from './webhook';

function setup(
  options: {
    permission?: unknown;
    mint?: () => Promise<unknown>;
    defaultBranch?: string;
    fail?: unknown;
    links?: Record<string, unknown>[];
    files?: Record<string, string>;
    link?: Record<string, unknown>;
    isPublic?: boolean;
    summary?: string;
    pull?: () => Promise<string>;
  } = {},
) {
  const github = new FakeGitHub();
  github.seed('main', { 'README.md': 'old' });
  const request = mockFn(async (route: string, params: Record<string, unknown> = {}) => {
    if (route === 'GET /repositories/{repository_id}') {
      return {
        status: 200,
        data: {
          full_name: 'org/site',
          name: 'site',
          private: options.isPublic !== true,
          archived: false,
          default_branch: options.defaultBranch ?? 'main',
          owner: { login: 'org' },
        },
      };
    }
    if (options.fail && route === 'POST /repos/{owner}/{repo}/git/trees') throw options.fail;
    if (route === 'GET /repos/{owner}/{repo}/collaborators/{username}/permission') {
      if (options.permission instanceof Error) throw options.permission;
      return { status: 200, data: options.permission };
    }
    return github.request(route, params);
  });
  const link = {
    id: 'link-1',
    projectId: 'p1',
    userId: 'u1',
    githubUserId: 7,
    githubLogin: 'ana',
    installationId: 11,
    repoId: 5,
    repoFullName: 'org/site',
    defaultBranch: 'main',
    private: true,
    status: 'active',
    lastPushedVersionId: null,
    lastPushedPaths: [],
    syncedCommitSha: null,
    pendingPush: null,
    decision: null,
    importedImages: {},
    errorCode: null,
    accessCheckedAt: null,
    notifiedErrorCode: null,
    hold: null,
    confirmedSecrets: [],
    ...options.link,
  };
  const links = {
    findOne: mockFn(async () => ({ ...link })),
    find: mockFn(async () => options.links ?? []),
    update: mockFn(),
    delete: mockFn(),
  };
  const projects = {
    findOne: mockFn(async () => ({ id: 'p1', userId: 'u1', codeVersionId: 'v1' })),
    findOneOrFail: mockFn(async () => ({ id: 'p1', userId: 'u1', codeVersionId: 'v1' })),
  };
  const versions = {
    findOne: mockFn(async () => ({
      id: 'v1',
      summary: options.summary ?? 'Hero',
      createdAt: new Date(),
    })),
    find: mockFn(),
  };
  const notifications = { create: mockFn(async () => ({})) };
  const app = {
    available: true,
    repoRequest: mockFn(options.mint ?? (async () => request)),
  };
  const redis = new FakeRedis();
  const queue = { pushAgain: mockFn(), push: mockFn() };
  const userTokens = {
    find: mockFn(async () => []),
    delete: mockFn(async () => ({ affected: 1 })),
  };
  // What the pull does is tested on its own (`github-pull.test.ts`, integration): here it has seen the branch's head.
  const pulls = {
    pull: mockFn(async (ctx: { link: Record<string, unknown>; head: { commitSha: string } }) => {
      if (options.pull) return options.pull();
      ctx.link.syncedCommitSha = ctx.head.commitSha;
      return 'synced';
    }),
  };
  const service = new GitHubSyncService(
    app as never,
    queue as never,
    {
      load: async () => ({
        files: new Map(Object.entries(options.files ?? { 'src/pages/Home.tsx': 'new' })),
        keptImages: [],
        imageUrls: new Map(),
        ownReadme: false,
      }),
    } as never,
    { currentPlan: mockFn(async () => 'starter') } as never,
    new GitHubLinkStates(queue as never, notifications as never, links as never),
    new GitHubUserCache(redis as never),
    links as never,
    projects as never,
    versions as never,
    {} as never,
    userTokens as never,
    redis as never,
    pulls as never,
  );
  return { service, links, notifications, github, queue, userTokens, pulls, link };
}

describe('GitHub push job (CE5.6, CE5.12)', () => {
  it('pushes when the linking user can still push', async () => {
    const { service, links, github } = setup({
      permission: { permission: 'write', user: { id: 7, permissions: { push: true } } },
    });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ status: 'active', lastPushedVersionId: 'v1' }),
    );
    expect(github.commits.size).toBe(2);
  });

  it('pauses when the linking user lost push access, and notifies once', async () => {
    const { service, links, notifications, github } = setup({
      permission: { permission: 'read', user: { id: 7, permissions: { push: false } } },
    });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ status: 'paused', errorCode: 'access_lost' }),
    );
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(github.commits.size).toBe(1);
  });

  it('pauses when GitHub no longer knows the user on the repo (404)', async () => {
    const { service, links } = setup({ permission: new FakeRequestError(404, 'Not Found') });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ status: 'paused', errorCode: 'access_lost' }),
    );
  });

  it('pauses the link when the app was uninstalled (404 on the token, GC0.2)', async () => {
    const { service, links } = setup({
      mint: () => Promise.reject(new FakeRequestError(404, 'Not Found')),
    });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ status: 'paused', errorCode: 'app_removed' }),
    );
  });

  const canPush = { permission: 'write', user: { id: 7, permissions: { push: true } } };

  it('pushes to the default branch GitHub reports now, and stores it (GC7.4)', async () => {
    const { service, links, github } = setup({ permission: canPush, defaultBranch: 'trunk' });
    github.seed('trunk', { 'README.md': 'old' });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ defaultBranch: 'trunk' }),
    );
    expect(github.commits.get(github.refs.get('trunk')!)!.message).not.toBe('seed');
  });

  it('a secret found by push protection stops the push, naming the file (GC7.1)', async () => {
    const { service, links } = setup({
      permission: canPush,
      fail: new FakeRequestError(409, 'Secret detected in content. Push cannot contain secrets.'),
    });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({
        status: 'error',
        errorCode: 'secret_blocked',
        lastError: expect.stringContaining('src/pages/Home.tsx'),
      }),
    );
  });

  it('a ruleset refusal is a protected branch (GC7.3)', async () => {
    const { service, links } = setup({
      permission: canPush,
      fail: new FakeRequestError(422, 'Repository rule violations found'),
    });
    await service.push('p1');
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ errorCode: 'branch_protected' }),
    );
  });

  it('GitHub down: the card says so from the third failure in a row, retries go on (GC7.6)', async () => {
    const failure = new FakeRequestError(502, 'Bad Gateway');
    for (const attempt of [1, 2]) {
      const { service, links } = setup({ permission: canPush, fail: failure });
      // eslint-disable-next-line no-await-in-loop -- two attempts
      await expect(service.push('p1', false, attempt)).rejects.toBe(failure);
      expect(links.update).not.toHaveBeenCalledWith(
        'link-1',
        expect.objectContaining({ errorCode: 'unavailable' }),
      );
    }
    const { service, links, notifications } = setup({ permission: canPush, fail: failure });
    await expect(service.push('p1', false, 3)).rejects.toBe(failure);
    expect(links.update).toHaveBeenCalledWith('link-1', {
      errorCode: 'unavailable',
      lastError: "GitHub isn't answering right now. We'll keep trying.",
    });
    expect(notifications.create).not.toHaveBeenCalled();
  });
});

/** The update that held a push (CE1.19), when there was one. */
const heldUpdate = (links: ReturnType<typeof setup>['links']) =>
  links.update.mock.calls
    .map((call) => (call as unknown[])[1] as Record<string, unknown>)
    .find((patch) => patch.errorCode === 'public_secret');

describe('A public repo and secret-looking code (CE1.19)', () => {
  const permission = { permission: 'write', user: { id: 7, permissions: { push: true } } };
  // A made-up value in the shape of a key.
  const KEY = ['sk', 'live', '51Habc123DEF456ghi'].join('_');
  const files = { 'src/pages/Home.tsx': 'new', 'src/config.ts': `export const k = '${KEY}';` };

  it('holds the push before anything is uploaded, naming the file and never the value', async () => {
    const { service, links, github, notifications } = setup({ permission, files, isPublic: true });
    await service.push('p1');
    const patch = heldUpdate(links)!;
    expect(patch).toMatchObject({
      status: 'error',
      hold: { kind: 'public_secret', files: ['src/config.ts'] },
    });
    expect(patch.lastError).toContain('src/config.ts');
    expect(JSON.stringify(links.update.mock.calls)).not.toContain(KEY);
    expect(JSON.stringify(notifications.create.mock.calls)).not.toContain(KEY);
    expect(notifications.create).toHaveBeenCalledTimes(1);
    // Nothing was written to GitHub, not even a blob.
    expect(github.calls.filter((call) => !call.route.startsWith('GET '))).toEqual([]);
  });

  it('a private repo is not held; the same repo made public is', async () => {
    const quiet = setup({ permission, files });
    await quiet.service.push('p1');
    expect(quiet.github.commits.size).toBe(2);
    // The stored link still says private: the repo's own answer counts.
    const { service, links, github } = setup({
      permission,
      files,
      isPublic: true,
      link: { private: true },
    });
    await service.push('p1');
    expect(heldUpdate(links)).toBeDefined();
    expect(github.commits.size).toBe(1);
  });

  it('pushes what the owner confirmed, and holds again for another key', async () => {
    const first = setup({ permission, files, isPublic: true });
    await first.service.push('p1');
    const { findings } = heldUpdate(first.links)!.hold as { findings: string[] };
    const link = { confirmedSecrets: findings };

    const confirmed = setup({ permission, files, isPublic: true, link });
    await confirmed.service.push('p1');
    expect(heldUpdate(confirmed.links)).toBeUndefined();
    expect(confirmed.github.commits.size).toBe(2);

    const other = `${KEY}zzz`;
    const again = setup({
      permission,
      files: { ...files, 'src/other.ts': other },
      isPublic: true,
      link,
    });
    await again.service.push('p1');
    expect(heldUpdate(again.links)).toMatchObject({ hold: { files: ['src/other.ts'] } });
  });

  it('a held link is looked at again on the next save, and goes on once the key is gone', async () => {
    const link = {
      status: 'error',
      errorCode: 'public_secret',
      notifiedErrorCode: 'public_secret',
    };
    const { service, links, github } = setup({ permission, isPublic: true, link });
    await service.push('p1');
    expect(github.commits.size).toBe(2);
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ status: 'active', errorCode: null, hold: null }),
    );
  });

  it('still held: no second notification', async () => {
    const link = {
      status: 'error',
      errorCode: 'public_secret',
      notifiedErrorCode: 'public_secret',
    };
    const { service, notifications } = setup({ permission, files, isPublic: true, link });
    await service.push('p1');
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('a key in a version summary never reaches the commit message', async () => {
    const { service, github } = setup({ permission, summary: `Use ${KEY}` });
    await service.push('p1');
    expect(github.commits.get(github.refs.get('main')!)!.message).not.toContain(KEY);
  });

  it('made private again, the held push goes', async () => {
    const held = { id: 'link-1', projectId: 'p1', errorCode: 'public_secret' };
    const { service, queue } = setup({ links: [held] });
    await service.handleWebhook(
      job({
        event: 'repository',
        action: 'privatized',
        repo: { id: 5, fullName: 'org/site', private: true },
      }),
    );
    expect(queue.push).toHaveBeenCalledWith('p1', { now: true });
  });
});

const job = (overrides: Record<string, unknown>) => ({
  event: 'installation_repositories',
  action: 'added',
  installationId: 11,
  account: null,
  userIds: [],
  repositories: [5],
  repo: null,
  push: null,
  ...overrides,
});

describe('GitHub events (GC1.3, GC1.5, GC0.2)', () => {
  it('a repo added to the app again resumes its link', async () => {
    const paused = { id: 'link-1', projectId: 'p1', errorCode: 'repo_removed' };
    const { service, links, queue } = setup({ links: [paused] });
    await service.handleWebhook(job({}));
    expect(links.update).toHaveBeenCalledWith(
      'link-1',
      expect.objectContaining({ status: 'active', errorCode: null }),
    );
    expect(queue.push).toHaveBeenCalledWith('p1', { now: true });
  });

  it('a revoked authorisation deletes the user token', async () => {
    const { service, userTokens } = setup();
    await service.handleWebhook(
      job({ event: 'github_app_authorization', action: 'revoked', userIds: [7] }),
    );
    expect(userTokens.delete).toHaveBeenCalledTimes(1);
  });

  it('reads the repos added from the payload', () => {
    expect(
      toWebhookJob('installation_repositories', {
        action: 'added',
        installation: { id: 11 },
        repositories_added: [{ id: 5 }],
        repositories_removed: [],
      }).repositories,
    ).toEqual([5]);
  });
});

describe('GitHub webhook (CE5.7, CE8.7)', () => {
  const secret = 'test-webhook-secret';
  const body = Buffer.from(JSON.stringify({ action: 'deleted', installation: { id: 11 } }));
  const sign = (raw: Buffer) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

  function webhook() {
    const seen = new Set<string>();
    const redis = {
      set: mockFn(async (key: string) => {
        if (seen.has(key)) return null;
        seen.add(key);
        return 'OK';
      }),
    };
    const queue = { webhook: mockFn() };
    const service = new GitHubWebhookService(
      { settings: { webhookSecret: secret } } as never,
      queue as never,
      redis as never,
    );
    return { service, queue };
  }

  it('checks the signature in constant time over the raw body', () => {
    expect(verifySignature(secret, body, sign(body))).toBe(true);
    expect(verifySignature(secret, body, 'sha256=00')).toBe(false);
    expect(verifySignature(secret, body, undefined)).toBe(false);
    expect(verifySignature(secret, Buffer.from(`${body.toString()} `), sign(body))).toBe(false);
  });

  it('ignores a bad signature', async () => {
    const { service, queue } = webhook();
    await expect(
      service.accept({
        rawBody: body,
        signature: 'sha256=abcd',
        event: 'installation',
        deliveryId: 'd1',
      }),
    ).resolves.toBe('bad_signature');
    expect(queue.webhook).not.toHaveBeenCalled();
  });

  it('handles each delivery once', async () => {
    const { service, queue } = webhook();
    const delivery = {
      rawBody: body,
      signature: sign(body),
      event: 'installation',
      deliveryId: 'd1',
    };
    await expect(service.accept(delivery)).resolves.toBe('queued');
    await expect(service.accept(delivery)).resolves.toBe('duplicate');
    expect(queue.webhook).toHaveBeenCalledTimes(1);
    expect(queue.webhook.mock.calls[0]![0]).toMatchObject({
      event: 'installation',
      action: 'deleted',
      installationId: 11,
    });
  });
});

/** The link after every update. */
const last = (links: ReturnType<typeof setup>['links']) =>
  Object.assign({}, ...links.update.mock.calls.map((call) => (call as unknown[])[1])) as Record<
    string,
    unknown
  >;

describe('Commits made on GitHub (GC11.1, GC11.8)', () => {
  const permission = { permission: 'write', user: { id: 7, permissions: { push: true } } };
  it('pulls before it pushes, and never on top of a commit it has not read', async () => {
    const { service, github, pulls, links } = setup({ permission });
    const seen = github.refs.get('main');
    await service.push('p1');
    expect(pulls.pull).toHaveBeenCalledTimes(1);
    expect(pulls.pull.mock.calls[0]![0].head.commitSha).toBe(seen);
    const head = github.refs.get('main')!;
    expect(github.commits.get(head)!.parents).toEqual([seen]);
    expect(last(links)).toMatchObject({ syncedCommitSha: head, pendingPush: null });
  });

  it('a commit that lands while we push is pulled in first, then we push on top', async () => {
    const { service, github, pulls } = setup({ permission });
    github.beforePatch = () => github.commitAs('ben', { 'src/ben.ts': 'export {};' });
    await service.push('p1');
    expect(pulls.pull).toHaveBeenCalledTimes(2);
    expect(github.textsAt()).toMatchObject({
      'src/ben.ts': 'export {};',
      'src/pages/Home.tsx': 'new',
    });
    expect(github.log()).toHaveLength(3);
  });

  it('nothing of the owner differs after the pull: no commit back (no ping-pong)', async () => {
    const { service, github, links } = setup({
      permission,
      files: { 'src/pages/Home.tsx': 'theirs', 'README.md': 'ours, always different' },
    });
    github.commitAs('ben', { 'src/pages/Home.tsx': 'theirs' });
    await service.push('p1');
    expect(github.log()).toEqual(['Edit', 'seed']);
    expect(last(links)).toMatchObject({ status: 'active', lastPushedVersionId: 'v1' });
  });

  it('nothing new on either side: GitHub is only asked where the branch is', async () => {
    const { service, github, pulls, link } = setup({
      permission,
      link: { lastPushedVersionId: 'v1', accessCheckedAt: new Date() },
    });
    link.syncedCommitSha = github.refs.get('main') as never;
    await service.push('p1');
    expect(pulls.pull).not.toHaveBeenCalled();
    expect(github.log()).toEqual(['seed']);
    expect(github.count('GET /repos/{owner}/{repo}/git/trees/{tree_sha}')).toBe(0);
  });

  it('a push whose answer got lost is recognised by the id stored before it, not by its message', async () => {
    const { service, github, pulls, link, links } = setup({
      permission,
      link: { accessCheckedAt: new Date() },
    });
    const ours = github.commitAs('bot', { 'src/pages/Home.tsx': 'new' }, 'our lost push');
    link.pendingPush = { sha: ours, versionId: 'v1', paths: ['src/pages/Home.tsx'] } as never;
    await service.push('p1');
    expect(pulls.pull).not.toHaveBeenCalled();
    expect(last(links)).toMatchObject({ syncedCommitSha: ours, lastPushedVersionId: 'v1' });
  });

  it('the project is busy: nothing is pushed, it asks again shortly', async () => {
    const { service, github, queue } = setup({ permission, pull: async () => 'busy' });
    await service.push('p1');
    expect(queue.pushAgain).toHaveBeenCalledWith('p1');
    expect(github.log()).toEqual(['seed']);
  });

  it('what a pull holds is stored for the owner, with one notification, and nothing is pushed', async () => {
    const hold = {
      kind: 'pull_blocked' as const,
      headSha: 'a'.repeat(40),
      commit: null,
      file: 'src/a.tsx',
      line: 3,
      message: 'Missing }',
    };
    const { service, github, links, notifications } = setup({
      permission,
      pull: () => Promise.reject(new GitHubPushError('pull_blocked', 'x', 'src/a.tsx', hold)),
    });
    await service.push('p1');
    expect(last(links)).toMatchObject({ status: 'error', errorCode: 'pull_blocked', hold });
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(github.log()).toEqual(['seed']);
  });

  it("GitHub's push event queues a sync, but not for our own commit, a tag or a paused link", async () => {
    const sha = 'b'.repeat(40);
    const push = (ref: string) => ({
      ...toWebhookJob('push', {
        ref,
        after: sha,
        repository: { id: 5, full_name: 'org/site', private: true },
        installation: { id: 11 },
      }),
    });
    const base = { id: 'link-1', projectId: 'p1', status: 'active', errorCode: null };
    const fresh = setup({ links: [{ ...base, syncedCommitSha: 'c'.repeat(40) }] });
    await fresh.service.handleWebhook(push('refs/heads/main'));
    expect(fresh.queue.push).toHaveBeenCalledWith('p1', { now: true });

    expect(push('refs/tags/v1').push).toBeNull();
    for (const row of [
      { ...base, syncedCommitSha: sha },
      { ...base, syncedCommitSha: null, pendingPush: { sha } },
      { ...base, syncedCommitSha: null, status: 'paused', errorCode: 'plan' },
    ]) {
      const quiet = setup({ links: [row] });
      // eslint-disable-next-line no-await-in-loop -- one case at a time
      await quiet.service.handleWebhook(push('refs/heads/main'));
      expect(quiet.queue.push).not.toHaveBeenCalled();
    }
  });
});
