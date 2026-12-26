import { generateKeyPairSync } from 'node:crypto';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntitlementService } from '../../src/plans/entitlement.service';
import type { AppConfigService } from '../../src/config/app-config.service';
import {
  ENTITIES,
  CodeVersionEntity,
  GitHubInstallationEntity,
  GitHubUserTokenEntity,
  ProjectEntity,
  ProjectGitHubLinkEntity,
  type UserEntity,
} from '../../src/database/entities';
import { GitHubAppService } from '../../src/integrations/github/github-app.service';
import type { GitHubQueue } from '../../src/integrations/github/github-queue';
import { GitHubService } from '../../src/integrations/github/github.service';
import {
  GitHubStateStore,
  GitHubTokensService,
} from '../../src/integrations/github/github-tokens.service';
import { GitHubUserCache } from '../../src/integrations/github/github-user-cache';
import { GitHubLinkStates } from '../../src/integrations/github/link-states';
import type { NotificationsService } from '../../src/notifications/notifications.service';
import { projectFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';

interface FakeInstallation {
  id: number;
  account: { id: number; login: string; type: 'User' | 'Organization' };
  repository_selection: 'all' | 'selected';
  suspended_at: string | null;
}

const ana = (id = 11): FakeInstallation => ({
  id,
  account: { id: 7, login: 'ana', type: 'User' },
  repository_selection: 'all',
  suspended_at: null,
});
const acme = (id = 20): FakeInstallation => ({
  id,
  account: { id: 99, login: 'acme', type: 'Organization' },
  repository_selection: 'selected',
  suspended_at: null,
});

/** A response as fetch returns it, with its `url` (pagination reads it). */
function json(status: number, body: unknown, url = 'https://api.github.com/'): Response {
  return Object.defineProperty(
    new Response(JSON.stringify(body), {
      status,
      // GitHub's OAuth helper dates the token from this header.
      headers: {
        'content-type': 'application/json; charset=utf-8',
        date: new Date().toUTCString(),
      },
    }),
    'url',
    { value: url },
  );
}

/**
 * GITHUB-CONNECT-PLAN GC10.1: the callback and the card's check with GitHub write to the real Postgres (installation
 * upserts and deletes, links pausing and resuming). GitHub is faked at the HTTP layer: the real Octokit calls a
 * stubbed `fetch`, so the request building, pagination and error mapping are the real ones.
 */
describe('GitHub connect against Postgres (GC10.1)', () => {
  let db: DataSource;
  let redis: Redis;
  let service: GitHubService;
  let states: GitHubStateStore;
  let user: UserEntity;
  let project: ProjectEntity;
  const pushes: string[] = [];
  const github = {
    installations: [] as FakeInstallation[],
    calls: [] as string[],
    revoked: false,
  };

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    );
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    github.calls.push(`${method} ${url.pathname}`);
    if (url.host === 'github.com' && url.pathname === '/login/oauth/access_token') {
      return json(200, {
        access_token: 'ghu_test',
        token_type: 'bearer',
        scope: '',
        expires_in: 28_800,
        refresh_token: 'ghr_test',
        refresh_token_expires_in: 15_811_200,
      });
    }
    if (github.revoked) return json(401, { message: 'Bad credentials' });
    if (method === 'GET' && url.pathname === '/user') return json(200, { id: 7, login: 'ana' });
    if (method === 'GET' && url.pathname === '/user/installations') {
      return json(
        200,
        { total_count: github.installations.length, installations: github.installations },
        url.toString(),
      );
    }
    return json(404, { message: 'Not Found' });
  };

  beforeAll(async () => {
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    redis = new Redis(process.env.REDIS_URL!);
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const config = {
      get: (group: string) =>
        group === 'github'
          ? {
              GITHUB_SYNC_ENABLED: true,
              GITHUB_APP_ID: '1',
              GITHUB_APP_SLUG: 'test-app',
              GITHUB_APP_CLIENT_ID: 'Iv1.test',
              GITHUB_APP_CLIENT_SECRET: 'secret',
              GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }),
              GITHUB_APP_WEBHOOK_SECRET: 'hook',
            }
          : {
              SITE_SECRETS_KEYS: process.env.SITE_SECRETS_KEYS,
              SITE_SECRETS_CURRENT: process.env.SITE_SECRETS_CURRENT,
            },
    } as unknown as AppConfigService;
    const app = new GitHubAppService(config);
    const queue = {
      push: async (projectId: string) => {
        pushes.push(projectId);
      },
      pending: async () => false,
    } as unknown as GitHubQueue;
    const notifications = { create: async () => ({}) } as unknown as NotificationsService;
    const links = db.getRepository(ProjectGitHubLinkEntity);
    states = new GitHubStateStore(redis);
    service = new GitHubService(
      app,
      new GitHubTokensService(app, db.getRepository(GitHubUserTokenEntity)),
      states,
      queue,
      { currentPlan: async () => 'starter' } as unknown as EntitlementService,
      new GitHubLinkStates(queue, notifications, links),
      new GitHubUserCache(redis),
      db.getRepository(GitHubInstallationEntity),
      links,
      db.getRepository(ProjectEntity),
      db.getRepository(CodeVersionEntity),
    );
  });

  beforeEach(async () => {
    await resetState(db);
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    github.installations = [ana(), acme()];
    github.calls = [];
    github.revoked = false;
    pushes.length = 0;
    user = await userFactory(db)();
    project = await projectFactory(db)({ userId: user.id });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await redis.quit();
    await db.destroy();
    await closeResetStateConnection();
  });

  const rows = () =>
    db
      .getRepository(GitHubInstallationEntity)
      .find({ where: { userId: user.id }, order: { installationId: 'ASC' } });

  async function connect(): Promise<void> {
    const state = await states.create({ userId: user.id, projectId: project.id });
    await expect(
      service.callback(user.id, { code: 'abc', state, installationId: 11, setupAction: 'install' }),
    ).resolves.toEqual({ result: 'connected', projectId: project.id, returnTo: 'code' });
  }

  /** The card's next open checks GitHub again (the once-a-minute key is cleared). */
  const nextMinute = () => redis.del(`github:reconciled:${user.id}`);

  async function linkTo(installationId: number, repoFullName: string) {
    const repo = db.getRepository(ProjectGitHubLinkEntity);
    return repo.save(
      repo.create({
        projectId: project.id,
        userId: user.id,
        githubUserId: 7,
        githubLogin: 'ana',
        installationId,
        repoId: 500,
        repoFullName,
        defaultBranch: 'main',
        private: true,
        status: 'active',
      }),
    );
  }

  it('the callback stores the token and each installation once, even when run twice', async () => {
    await connect();
    await connect();
    expect(
      (await rows()).map((row) => [row.installationId, row.accountLogin, row.accountType]),
    ).toEqual([
      [11, 'ana', 'User'],
      [20, 'acme', 'Organization'],
    ]);
    const token = await db
      .getRepository(GitHubUserTokenEntity)
      .findOneByOrFail({ userId: user.id });
    expect(token).toMatchObject({ githubUserId: 7, githubLogin: 'ana' });
    // The token is sealed, never stored in the clear.
    expect(token.ciphertext.toString('utf8')).not.toContain('ghu_test');
  });

  it('an uninstall seen on the card deletes the row and pauses the link; reinstalling resumes it', async () => {
    await connect();
    const link = await linkTo(20, 'acme/site');

    github.installations = [ana()];
    await nextMinute();
    const card = await service.state(user.id, project);
    expect(card.installations.map((item) => item.id)).toEqual([11]);
    expect((await rows()).map((row) => row.installationId)).toEqual([11]);
    const paused = await db.getRepository(ProjectGitHubLinkEntity).findOneByOrFail({ id: link.id });
    expect(paused).toMatchObject({ status: 'paused', errorCode: 'app_removed' });
    expect(card.link).toMatchObject({ errorCode: 'app_removed', settingsUrl: null });

    // GC0.2: installed again on the same organisation (a new installation id).
    github.installations = [ana(), acme(21)];
    await nextMinute();
    const again = await service.state(user.id, project);
    const resumed = await db
      .getRepository(ProjectGitHubLinkEntity)
      .findOneByOrFail({ id: link.id });
    expect(resumed).toMatchObject({ status: 'active', errorCode: null, installationId: 21 });
    expect(pushes).toEqual([project.id]);
    expect(again.link?.settingsUrl).toBe(
      'https://github.com/organizations/acme/settings/installations/21',
    );
  });

  it('a suspended installation pauses its link and leaves the account list', async () => {
    await connect();
    const link = await linkTo(20, 'acme/site');
    github.installations = [ana(), { ...acme(), suspended_at: '2026-11-05T10:00:00Z' }];
    await nextMinute();
    const card = await service.state(user.id, project);
    expect(card.installations.map((item) => item.id)).toEqual([11]);
    expect(
      await db.getRepository(ProjectGitHubLinkEntity).findOneByOrFail({ id: link.id }),
    ).toMatchObject({
      status: 'paused',
      errorCode: 'suspended',
    });
    expect((await rows()).find((row) => row.installationId === 20)?.suspendedAt).toBeInstanceOf(
      Date,
    );
  });

  it('a revoked authorisation drops the token; the link keeps its state', async () => {
    await connect();
    const link = await linkTo(11, 'ana/site');
    github.revoked = true;
    await nextMinute();
    const card = await service.state(user.id, project);
    expect(card).toMatchObject({ connected: false, installations: [] });
    expect(await db.getRepository(GitHubUserTokenEntity).countBy({ userId: user.id })).toBe(0);
    expect(
      await db.getRepository(ProjectGitHubLinkEntity).findOneByOrFail({ id: link.id }),
    ).toMatchObject({
      status: 'active',
    });
  });

  it('a held push is stored and let through by a yes to exactly those findings (CE1.19)', async () => {
    await connect();
    const link = await linkTo(11, 'ana/site');
    const repo = db.getRepository(ProjectGitHubLinkEntity);
    expect(await repo.findOneByOrFail({ id: link.id })).toMatchObject({
      hold: null,
      confirmedSecrets: [],
    });
    const key = 'a'.repeat(64);
    await repo.update(link.id, {
      private: false,
      status: 'error',
      errorCode: 'public_secret',
      hold: { kind: 'public_secret', key, files: ['src/a.ts'], findings: ['f1'] },
    });
    await expect(
      service.pushAnyway(user.id, project, { key: 'b'.repeat(64) }),
    ).rejects.toMatchObject({ response: { code: 'GITHUB_HOLD_CHANGED' } });
    expect(pushes).toEqual([]);
    const card = await service.pushAnyway(user.id, project, { key });
    expect(card.link).toMatchObject({ status: 'active', errorCode: null, hold: null });
    expect(await repo.findOneByOrFail({ id: link.id })).toMatchObject({ confirmedSecrets: ['f1'] });
    expect(pushes).toEqual([project.id]);
  });
});
