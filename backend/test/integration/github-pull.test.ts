import type { GitHubHoldDto } from '@repo/shared';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppDbService } from '../../src/apps/app-db.service';
import { AssetsService } from '../../src/assets/assets.service';
import { CodeStoreService, type FileEdit } from '../../src/code/code-store.service';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  AgentRunEntity,
  AgentSessionEntity,
  AssetEntity,
  CodeVersionEntity,
  DeploymentEntity,
  ENTITIES,
  GitHubInstallationEntity,
  GitHubUserTokenEntity,
  NotificationEntity,
  ProjectEntity,
  ProjectGitHubLinkEntity,
} from '../../src/database/entities';
import { VERSION_TRAILER } from '../../src/integrations/github/commit-message';
import type { GitHubAppService } from '../../src/integrations/github/github-app.service';
import { GitHubExportSource } from '../../src/integrations/github/export-source';
import type { GitHubQueue } from '../../src/integrations/github/github-queue';
import { GitHubService } from '../../src/integrations/github/github.service';
import { GitHubSyncService } from '../../src/integrations/github/github-sync.service';
import type { GitHubTokensService } from '../../src/integrations/github/github-tokens.service';
import { GitHubUserCache } from '../../src/integrations/github/github-user-cache';
import { FakeGitHub, FakeRedis } from '../../src/integrations/github/fake-github.test-helper';
import { GitHubLinkStates } from '../../src/integrations/github/link-states';
import { RepoImages } from '../../src/integrations/github/pull/bring-images';
import { GitHubPullService } from '../../src/integrations/github/pull/pull.service';
import type { GitHubRequest } from '../../src/integrations/github/push';
import { NotificationsService } from '../../src/notifications/notifications.service';
import type { EntitlementService } from '../../src/plans/entitlement.service';
import { projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const NOTE = 'src/components/Note.tsx';
const note = (...lines: string[]) =>
  `export default function Note() {\n  return (\n    <ul>\n${lines
    .map((line) => `      <li>${line}</li>\n`)
    .join('')}    </ul>\n  );\n}\n`;
const shows = (src: string) =>
  `export default function Note() {\n  return <img src="${src}" alt="Team" />;\n}\n`;
const NOTES = ['one', 'two', 'three', 'four', 'five'];

/**
 * GC10: commits pushed to the linked repo from someone's own computer come back into the project. The real code store
 * (rules, build, versions), assets and Postgres; GitHub is the in-memory one.
 */
describe('Pulling from GitHub (GC10)', () => {
  let testApp: TestApp;
  let db: DataSource;
  let store: CodeStoreService;
  let sync: GitHubSyncService;
  let card: GitHubService;
  let github: FakeGitHub;
  let project: ProjectEntity;
  const asked = { now: 0, again: 0 };

  const request: GitHubRequest = async (route, params) => {
    if (route === 'GET /repositories/{repository_id}') {
      return {
        status: 200,
        data: {
          full_name: 'ana/site',
          name: 'site',
          private: true,
          archived: false,
          default_branch: 'main',
          owner: { login: 'ana' },
        },
      };
    }
    if (route === 'GET /repos/{owner}/{repo}/collaborators/{username}/permission') {
      return { status: 200, data: { permission: 'admin', user: { id: 7 } } };
    }
    return github.request(route, params);
  };

  beforeAll(async () => {
    // The fake storage's own address, as production's is the assets domain.
    testApp = await createTestApp({
      env: { ASSETS_PUBLIC_BASE_URL: 'https://fake-assets.test' },
    });
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    const get = <T>(token: abstract new (...args: never[]) => T): T =>
      testApp.app.get(token, { strict: false });
    store = get(CodeStoreService);
    const links = db.getRepository(ProjectGitHubLinkEntity);
    const versions = db.getRepository(CodeVersionEntity);
    const redis = new FakeRedis();
    const app = {
      available: true,
      repoRequest: async () => request,
    } as unknown as GitHubAppService;
    const queue = {
      push: async () => void (asked.now += 1),
      pushAgain: async () => void (asked.again += 1),
      pending: async () => false,
    } as unknown as GitHubQueue;
    const entitlements = { currentPlan: async () => 'starter' } as unknown as EntitlementService;
    const states = new GitHubLinkStates(queue, get(NotificationsService), links);
    const cache = new GitHubUserCache(redis as never);
    const source = new GitHubExportSource(
      store,
      testApp.storage as never,
      get(AppConfigService),
      db,
    );
    sync = new GitHubSyncService(
      app,
      queue,
      source,
      entitlements,
      states,
      cache,
      links,
      db.getRepository(ProjectEntity),
      versions,
      db.getRepository(GitHubInstallationEntity),
      db.getRepository(GitHubUserTokenEntity),
      redis as never,
      new GitHubPullService(
        store,
        source,
        new RepoImages(get(AssetsService), db.getRepository(AssetEntity)),
        get(AppDbService),
        links,
        versions,
        db.getRepository(AgentRunEntity),
      ),
    );
    card = new GitHubService(
      app,
      { find: async () => null } as unknown as GitHubTokensService,
      {} as never,
      queue,
      entitlements,
      states,
      cache,
      db.getRepository(GitHubInstallationEntity),
      links,
      db.getRepository(ProjectEntity),
      versions,
    );
  });

  beforeEach(async () => {
    await resetState(db);
    github = new FakeGitHub();
    const user = await userFactory(db)();
    const { id } = await projectFactory(db)({ userId: user.id });
    await store.ensureCode(id);
    project = await db.getRepository(ProjectEntity).findOneByOrFail({ id });
    await saved({ kind: 'write', path: NOTE, content: note(...NOTES) });
    const links = db.getRepository(ProjectGitHubLinkEntity);
    await links.save(
      links.create({
        projectId: id,
        userId: user.id,
        githubUserId: 7,
        githubLogin: 'ana',
        installationId: 11,
        repoId: 500,
        repoFullName: 'ana/site',
        defaultBranch: 'main',
        private: true,
        status: 'active',
      }),
    );
    await sync.push(id);
    asked.now = 0;
    asked.again = 0;
  });

  afterAll(async () => {
    await db.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** A save by the owner in the Code view. */
  async function saved(...edits: FileEdit[]): Promise<void> {
    const result = await store.applyEdits(project.id, project.userId, edits, {
      source: 'OWNER',
      summary: 'Owner edit',
    });
    expect(result).toMatchObject({ ok: true });
  }
  const link = () =>
    db.getRepository(ProjectGitHubLinkEntity).findOneByOrFail({ projectId: project.id });
  const files = () => store.readFiles(project.id);
  const versions = () =>
    db
      .getRepository(CodeVersionEntity)
      .find({ where: { projectId: project.id }, order: { createdAt: 'DESC' } });
  const hold = async <K extends GitHubHoldDto['kind']>(kind: K) => {
    const state = await card.state(project.userId, project);
    expect(state.link?.hold?.kind).toBe(kind);
    return state.link!.hold as Extract<GitHubHoldDto, { kind: K }>;
  };
  /** Nothing went in or out while the owner is asked. */
  async function untouched(run: () => Promise<void>): Promise<void> {
    const before = [await files(), (await versions()).length, github.refs.get('main')];
    await run();
    expect([await files(), (await versions()).length, github.refs.get('main')]).toEqual(before);
  }

  it('an untouched repo is left alone, however often it syncs', async () => {
    expect(github.log()).toHaveLength(2);
    const { length } = await versions();
    await card.pushNow(project.userId, project);
    await sync.push(project.id);
    await sync.push(project.id);
    expect(github.log()).toHaveLength(2);
    expect(await versions()).toHaveLength(length);
  });

  it('a commit comes into the draft as one version with Undo, and nothing goes back', async () => {
    const before = await files();
    github.commitAs('ben', { [NOTE]: note('uno', 'two', 'three', 'four', 'five') }, 'Translate');
    github.commitAs(
      'ben',
      {
        'src/components/Badge.tsx': 'export const Badge = () => <b>New</b>;\n',
        'package.json': '{}',
        '.github/workflows/ci.yml': 'on: push',
      },
      'Add a badge',
    );
    await sync.push(project.id);

    const after = await files();
    expect(after.get(NOTE)).toBe(note('uno', 'two', 'three', 'four', 'five'));
    expect(after.get('src/components/Badge.tsx')).toContain('New');
    expect(after.size).toBe(before.size + 1);
    const [version] = await versions();
    expect(version).toMatchObject({
      source: 'OWNER',
      externalClient: 'GitHub',
      summary: '2 commits from GitHub by ben',
    });
    // Two pushes of ours, two commits of theirs, and no answer to them.
    expect(github.log()).toHaveLength(4);
    // The draft only.
    expect(await db.getRepository(DeploymentEntity).countBy({ projectId: project.id })).toBe(0);

    const now = (await card.state(project.userId, project)).link!;
    expect(now).toMatchObject({ status: 'active', hold: null });
    expect(now.lastPull).toMatchObject({
      total: 2,
      files: ['src/components/Badge.tsx', NOTE],
      ignored: [{ path: 'package.json' }],
      versionId: version!.id,
    });
    expect(now.lastPull!.commits.map((item) => item.message)).toEqual(['Translate', 'Add a badge']);

    // Undo works like for any version, and is pushed as a commit on top.
    expect(await store.revert(project.id, project.userId, version!.id)).toMatchObject({ ok: true });
    expect(await files()).toEqual(before);
    await sync.push(project.id);
    expect(github.textsAt()[NOTE]).toBe(note(...NOTES));
    expect(github.textsAt()['src/components/Badge.tsx']).toBeUndefined();
    // Their workflow stays, whatever we push.
    expect(github.textsAt()['.github/workflows/ci.yml']).toBe('on: push');
  });

  it('work on both sides meets: different lines of one file, and other files', async () => {
    github.commitAs('ben', { [NOTE]: note('uno', 'two', 'three', 'four', 'five') });
    await saved(
      { kind: 'write', path: NOTE, content: note('one', 'two', 'three', 'four', 'cinco') },
      { kind: 'write', path: 'src/components/Mine.tsx', content: 'export const Mine = 1;\n' },
    );
    await sync.push(project.id);
    const both = note('uno', 'two', 'three', 'four', 'cinco');
    expect((await files()).get(NOTE)).toBe(both);
    expect(github.textsAt()).toMatchObject({
      [NOTE]: both,
      'src/components/Mine.tsx': 'export const Mine = 1;\n',
    });
    const head = github.refs.get('main')!;
    expect(await link()).toMatchObject({ syncedCommitSha: head, pendingPush: null });
    // Settled: another sync does nothing.
    await sync.push(project.id);
    expect(github.refs.get('main')).toBe(head);
  });

  describe('the same line changed on both sides (GC10.5)', () => {
    const theirs = note('uno', 'two', 'three', 'four', 'five');
    const ours = note('eins', 'two', 'three', 'four', 'five');
    beforeEach(async () => {
      github.commitAs('ben', { [NOTE]: theirs, 'src/components/B.tsx': 'export const B = 1;\n' });
      await saved({ kind: 'write', path: NOTE, content: ours });
      await untouched(() => sync.push(project.id));
    });

    it('asks once, and keeps asking without another notification', async () => {
      expect(await hold('conflict')).toEqual({
        kind: 'conflict',
        headSha: github.refs.get('main'),
        files: [{ path: NOTE, change: 'both' }],
      });
      await untouched(() => sync.push(project.id));
      expect(await db.getRepository(NotificationEntity).count()).toBe(1);
    });

    it.each(['github', 'ours'] as const)('the owner picks: %s', async (choice) => {
      const { headSha } = await hold('conflict');
      await card.resolve(project.userId, project, {
        kind: 'conflict',
        headSha,
        files: { [NOTE]: choice },
      });
      await sync.push(project.id);
      const kept = choice === 'github' ? theirs : ours;
      expect((await files()).get(NOTE)).toBe(kept);
      expect(github.textsAt()[NOTE]).toBe(kept);
      // The rest of their commit came in either way.
      expect((await files()).has('src/components/B.tsx')).toBe(true);
      expect(await link()).toMatchObject({ status: 'active', hold: null, decision: null });
    });

    it('a choice is for the commit and the file they saw, nothing newer', async () => {
      const { headSha } = await hold('conflict');
      const answer = { kind: 'conflict' as const, headSha, files: { [NOTE]: 'ours' as const } };
      await card.resolve(project.userId, project, answer);
      const newer = github.commitAs('ben', { [NOTE]: note('un', 'two', 'three', 'four', 'five') });
      await untouched(() => sync.push(project.id));
      expect(await hold('conflict')).toMatchObject({ headSha: newer });

      await card.resolve(project.userId, project, { ...answer, headSha: newer });
      await saved({ kind: 'write', path: NOTE, content: note('ein', 'zwei', 'three') });
      await untouched(() => sync.push(project.id));
      await hold('conflict');
    });
  });

  describe("a commit the site can't take (GC10.6)", () => {
    it('says which commit, file and line; a fixed commit goes on by itself', async () => {
      const broken = note(...NOTES).replace('</ul>', '');
      github.commitAs('ben', { [NOTE]: broken }, 'Oops');
      await untouched(() => sync.push(project.id));
      const held = await hold('pull_blocked');
      expect(held).toMatchObject({
        file: NOTE,
        commit: { message: 'Oops', author: 'ben', sha: github.refs.get('main') },
      });
      expect(held.line).toBeGreaterThan(0);
      expect(held.message).not.toBe('');

      github.commitAs('ben', { [NOTE]: note('fixed') }, 'Fix it');
      await sync.push(project.id);
      expect((await files()).get(NOTE)).toBe(note('fixed'));
      expect(await link()).toMatchObject({ status: 'active', hold: null });
    });

    it.each([
      ['a script', '<script>alert(1)</script>'],
      ['an iframe', '<iframe src="https://evil.example" />'],
    ])('the same rules as any save: %s', async (_name, element) => {
      github.commitAs('ben', {
        [NOTE]: `export default function Note() {\n  return <div>${element}</div>;\n}\n`,
      });
      await untouched(() => sync.push(project.id));
      expect((await hold('pull_blocked')).file).toBe(NOTE);
    });

    it("our version goes back on top as an ordinary commit; theirs stays in the repo's history", async () => {
      const theirs = github.commitAs('ben', {
        [NOTE]: 'export default (',
        'src/components/New.tsx': 'export const New = (',
      });
      await sync.push(project.id);
      const { headSha } = await hold('pull_blocked');
      await card.resolve(project.userId, project, { kind: 'replace', headSha });
      const before = await files();
      await sync.push(project.id);
      expect(await files()).toEqual(before);
      expect(github.textsAt()[NOTE]).toBe(note(...NOTES));
      expect(github.textsAt()['src/components/New.tsx']).toBeUndefined();
      const head = github.refs.get('main')!;
      expect(github.commits.get(head)!.parents).toEqual([theirs]);
      expect(await link()).toMatchObject({ status: 'active', hold: null });
    });
  });

  it('a commit that opens data to everyone waits for the yes a hand save needs (GC10.7)', async () => {
    const schema = {
      version: 1,
      collections: {
        orders: {
          label: 'Orders',
          kind: 'content',
          titleField: 'title',
          fields: { title: { type: 'text', required: true, max: 80 } },
          rules: { list: 'true', view: 'true', create: 'owner', update: 'owner', delete: 'owner' },
        },
      },
    };
    const text = `${JSON.stringify(schema, null, 2)}\n`;
    github.commitAs('ben', { 'app/schema.json': text }, 'Open the orders');
    await untouched(() => sync.push(project.id));
    const { key, details } = await hold('access_confirm');
    expect(details).toEqual(['Anyone can now see: Orders.']);
    await card.resolve(project.userId, project, { kind: 'access', key });
    await sync.push(project.id);
    expect((await files()).get('app/schema.json')).toBe(text);
    expect(await link()).toMatchObject({ status: 'active', hold: null });
  });

  it("a new image becomes the project's own and the code points at it; an SVG stays out (GC10.4)", async () => {
    const png = await sharp({
      create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 30, b: 30 } },
    })
      .png()
      .toBuffer();
    github.commitAs('ben', {
      'public/images/team.png': png,
      'public/images/logo.svg': '<svg onload="alert(1)"/>',
      [NOTE]: shows('/images/team.png'),
    });
    await sync.push(project.id);
    const [asset] = await db.getRepository(AssetEntity).findBy({ projectId: project.id });
    expect(asset).toMatchObject({ status: 'READY', alt: 'team' });
    expect((await files()).get(NOTE)).toBe(shows(asset!.url));
    expect((await link()).lastPull?.ignored).toMatchObject([{ path: 'public/images/logo.svg' }]);
    // The repo keeps its own name for the picture, now and with our next push.
    expect(github.log()).toHaveLength(3);
    await saved({ kind: 'write', path: 'src/components/C.tsx', content: 'export const C = 1;\n' });
    await sync.push(project.id);
    expect(github.textsAt()[NOTE]).toBe(shows('/images/team.png'));
    expect([...github.filesAt('main').keys()].filter((path) => path.includes('images/'))).toEqual([
      'public/images/team.png',
      'public/images/logo.svg',
    ]);
    expect(await db.getRepository(AssetEntity).countBy({ projectId: project.id })).toBe(1);
  });

  it('while the AI works on the project, nothing comes in; it asks again', async () => {
    const sessions = db.getRepository(AgentSessionEntity);
    const session = await sessions.save(
      sessions.create({ projectId: project.id, userId: project.userId }),
    );
    const runs = db.getRepository(AgentRunEntity);
    const run = await runs.save(
      runs.create({
        id: uuidv7(),
        sessionId: session.id,
        projectId: project.id,
        userId: project.userId,
        triggerMessageId: 'msg',
        status: 'RUNNING',
        promptVersion: 'test',
        heartbeatAt: new Date(),
        startedAt: new Date(),
      }),
    );
    github.commitAs('ben', { [NOTE]: note('late') });
    await untouched(() => sync.push(project.id));
    expect(asked.again).toBe(1);
    await runs.update(run.id, { status: 'COMPLETED' });
    await sync.push(project.id);
    expect((await files()).get(NOTE)).toBe(note('late'));
  });

  it('after a force push, the version pushed last is what both sides are compared with', async () => {
    const mine = note('one', 'two', 'three', 'four', 'mine');
    // The history was started over with one more change: our commits are gone from GitHub.
    const tree = new Map(github.filesAt('main'));
    const old = [...github.commits.keys()];
    github.refs.delete('main');
    github.commit('main', tree, 'Start over');
    github.commitAs('ben', { [NOTE]: note('uno', 'two', 'three', 'four', 'five') });
    for (const sha of old) github.commits.delete(sha);
    await saved({ kind: 'write', path: NOTE, content: mine });
    await sync.push(project.id);
    const both = note('uno', 'two', 'three', 'four', 'mine');
    expect((await files()).get(NOTE)).toBe(both);
    expect(github.textsAt()[NOTE]).toBe(both);
  });

  it('two projects on one repo stop instead of replacing each other', async () => {
    const other = await projectFactory(db)({ userId: project.userId });
    await store.ensureCode(other.id);
    const { versionId } = await store.head(other.id);
    github.commitAs(
      'bot',
      { [NOTE]: note('other site') },
      `Update\n\n${VERSION_TRAILER}: ${versionId}`,
    );
    await untouched(() => sync.push(project.id));
    expect((await hold('pull_blocked')).message).toContain('Another project');
  });
});
