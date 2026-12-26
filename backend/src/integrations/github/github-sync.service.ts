import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { Between, In, type Repository } from 'typeorm';
import { scrubSecrets } from '@repo/shared/app';
import { planAllows } from '@repo/shared/plans';
import { EntitlementService } from '../../plans/entitlement.service';
import {
  CodeVersionEntity,
  GitHubInstallationEntity,
  GitHubUserTokenEntity,
  ProjectEntity,
  ProjectGitHubLinkEntity,
} from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { commitMessage } from './commit-message';
import { classifyPushError, describeError, errorStatus, GitHubPushError } from './errors';
import { GitHubAppService } from './github-app.service';
import { GitHubExportSource } from './export-source';
import type { ExportTreeResult } from '../../code/export';
import { GitHubQueue, type GitHubWebhookJob } from './github-queue';
import { GitHubUserCache } from './github-user-cache';
import { GitHubLinkStates } from './link-states';
import { gitBlobSha, type GitHubRequest, HeadMovedError, pushTree, readHead } from './push';
import { heldImages } from './pull/bring-images';
import { type PullContext, GitHubPullService } from './pull/pull.service';
import { RepoReader } from './pull/repo-reader';
import { isOwnerRepoPath } from './pull/repo-paths';
import { isHeld } from './held-codes';
import { namedFiles, publicSecretHold } from './secret-hold';
import { upsertInstallation } from './upsert-installation';

export { statusFor } from './link-states';

/** CE5.12: how long a confirmed push access is trusted. */
export const ACCESS_CHECK_MS = 60 * 60_000;
const LOCK_TTL_MS = 10 * 60_000;
const MAX_SUMMARIES = 200;
/** GITHUB-CONNECT-PLAN GC7.6: a transient failure shows on the card from this failure in a row on. */
export const SHOW_TRANSIENT_AFTER = 3;
/** GC10.1: how often one job pulls again because the branch moved while it pushed. */
const MAX_ROUNDS = 3;

/** Outside a Supabase project its paths are never in the export, so one rule serves both. */
const owned = (path: string) => isOwnerRepoPath(path, true);

/** Thrown when another worker is pushing the same project; BullMQ retries it with backoff. */
export class PushLockedError extends Error {
  constructor() {
    super('github push already running');
  }
}

/**
 * CE5.4–CE5.12, the worker's half: one push per job (the head at run time), the webhook events, and resuming links
 * paused by a lapsed plan.
 */
@Injectable()
export class GitHubSyncService {
  private readonly logger = new Logger('github');

  constructor(
    private readonly app: GitHubAppService,
    private readonly queue: GitHubQueue,
    private readonly exportSource: GitHubExportSource,
    private readonly entitlements: EntitlementService,
    private readonly linkStates: GitHubLinkStates,
    private readonly userCache: GitHubUserCache,
    @InjectRepository(ProjectGitHubLinkEntity)
    private readonly links: Repository<ProjectGitHubLinkEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(CodeVersionEntity) private readonly versions: Repository<CodeVersionEntity>,
    @InjectRepository(GitHubInstallationEntity)
    private readonly installations: Repository<GitHubInstallationEntity>,
    @InjectRepository(GitHubUserTokenEntity)
    private readonly userTokens: Repository<GitHubUserTokenEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly pulls: GitHubPullService,
  ) {}

  /**
   * CE5.6, GC10.1: one sync: whatever is new on the branch comes in, then the project's changes go out.
   * `finalAttempt`: a transient failure now marks the link instead of retrying. `attempt`: which try this is (from 1),
   * so a transient failure shows on the card only from the third in a row (GC7.6).
   */
  async push(projectId: string, finalAttempt = false, attempt = 1): Promise<void> {
    if (!this.app.available) return;
    const link = await this.links.findOne({ where: { projectId } });
    if (!link || (link.status !== 'active' && !isHeld(link))) return;
    // A deleted project isn't pushed (soft-deleted rows aren't found); the purge removes the link.
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project) return;
    if (project.userId !== link.userId) {
      // CE5.10: moved to another account; the installation belongs to the old owner.
      await this.links.delete({ id: link.id });
      this.logger.log(`github.link_removed_after_transfer projectId=${projectId}`);
      return;
    }
    // CE5.10: a lapsed plan pauses pushes; the sweep resumes them on resubscribing.
    if (!planAllows(await this.entitlements.currentPlan(project.userId), 'githubSync')) {
      await this.linkStates.setProblem(link, 'plan');
      return;
    }
    if (!project.codeVersionId) return;

    const release = await this.lock(projectId);
    if (!release) throw new PushLockedError();
    let pushedVersionId: string | null = null;
    try {
      pushedVersionId = await this.syncLocked(link);
    } catch (error) {
      const code = classifyPushError(error);
      if (code || finalAttempt) {
        this.logger.warn(`github.push_failed projectId=${projectId} ${describeError(error)}`);
        const { file, hold } =
          error instanceof GitHubPushError ? error : { file: null, hold: null };
        await this.linkStates.setProblem(link, code ?? 'unavailable', file, hold);
        return;
      }
      this.logger.warn(
        `github.push_retry projectId=${projectId} attempt=${attempt} ${describeError(error)}`,
      );
      // A held link keeps saying what it waits for (its error code is what brings it back here).
      if (attempt >= SHOW_TRANSIENT_AFTER && !isHeld(link))
        await this.linkStates.showTransient(link);
      throw error;
    } finally {
      await release();
    }
    // CE5.6 (lost update): a version saved while this push ran gets its own push.
    const now = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, codeVersionId: true },
    });
    if (pushedVersionId && now?.codeVersionId && now.codeVersionId !== pushedVersionId) {
      await this.queue.pushAgain(projectId);
    }
  }

  /** The version the repo holds now; null when the sync has to wait (asked again shortly) or the link is gone. */
  private async syncLocked(link: ProjectGitHubLinkEntity): Promise<string | null> {
    let request: GitHubRequest;
    try {
      request = await this.app.repoRequest(link.installationId, link.repoId);
    } catch (error) {
      const status = errorStatus(error);
      if (status === 404 || status === 401)
        throw new GitHubPushError('app_removed', describeError(error));
      if (status === 403) throw new GitHubPushError('suspended', describeError(error));
      if (status === 422) throw new GitHubPushError('repo_removed', describeError(error));
      throw error;
    }

    const repo = (
      await request('GET /repositories/{repository_id}', { repository_id: link.repoId })
    ).data as {
      full_name: string;
      name: string;
      private: boolean;
      archived: boolean;
      default_branch?: string;
      owner: { login: string };
    };
    // GC7.4: the repo's current default branch, read each time (the owner may have renamed it).
    const branch = repo.default_branch || link.defaultBranch;
    if (
      repo.full_name !== link.repoFullName ||
      repo.private !== link.private ||
      branch !== link.defaultBranch
    ) {
      link.repoFullName = repo.full_name;
      link.private = repo.private;
      link.defaultBranch = branch;
      await this.links.update(link.id, {
        repoFullName: repo.full_name,
        private: repo.private,
        defaultBranch: branch,
      });
    }
    if (repo.archived) throw new GitHubPushError('repo_archived', 'archived');

    // Sync now, Retry and a resumed link (they clear the check): compared file by file even without a new version.
    const thorough = link.accessCheckedAt === null;
    await this.checkAccess(link, request, repo.owner.login, repo.name);

    const place = { request, owner: repo.owner.login, repo: repo.name };
    for (let round = 1; ; round += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop -- another round only when the branch moved under us
        return await this.syncOnce(link, place, repo.private, thorough);
      } catch (error) {
        // Someone pushed while we did: their commit comes in first.
        if (!(error instanceof HeadMovedError) || round >= MAX_ROUNDS) throw error;
      }
    }
  }

  private async syncOnce(
    link: ProjectGitHubLinkEntity,
    place: Pick<PullContext, 'request' | 'owner' | 'repo'>,
    isPrivate: boolean,
    thorough: boolean,
  ): Promise<string | null> {
    const { request, owner, repo } = place;
    const branch = link.defaultBranch;
    const reader = new RepoReader(request, owner, repo);
    const found = await readHead(request, owner, repo, branch);
    const head = found === 'empty' ? null : found;
    if (head && head.commitSha !== link.syncedCommitSha) {
      await this.adoptPendingPush(link, reader, head.commitSha);
    }

    // GC10.1: never a push on top of work we haven't read.
    const behind = head !== null && head.commitSha !== link.syncedCommitSha;
    if (behind) {
      const outcome = await this.pulls.pull({
        ...place,
        link,
        project: await this.projects.findOneOrFail({ where: { id: link.projectId } }),
        head,
      });
      if (outcome === 'gone') return null;
      if (outcome === 'busy') {
        await this.queue.pushAgain(link.projectId);
        return null;
      }
    }

    const { codeVersionId } = await this.projects.findOneOrFail({
      where: { id: link.projectId },
      select: { id: true, codeVersionId: true },
    });
    const headVersionId = codeVersionId!;
    const settled = {
      status: 'active',
      errorCode: null,
      lastError: null,
      notifiedErrorCode: null,
      hold: null,
      lastPushedVersionId: headVersionId,
    } as const;
    if (head && !behind && !thorough && headVersionId === link.lastPushedVersionId) {
      // Nothing new on either side. A link that waited for something is fine again.
      if (link.errorCode) await this.links.update(link.id, settled);
      return headVersionId;
    }

    const names = Object.keys(link.importedImages);
    const inRepo = head && (behind || names.length) ? await reader.tree(head.commitSha) : null;
    const held = heldImages(link.importedImages, (path) => inRepo?.get(path)?.sha);
    const tree = await this.exportSource.load(link.projectId, undefined, held.byUrl);
    // GC10.8, no ping-pong: after a pull only the owner's own files are worth a commit. What our export writes by
    // itself follows with their next change.
    if (behind && inRepo && !this.ownerFilesDiffer(link, tree, inRepo)) {
      await this.links.update(link.id, settled);
      return headVersionId;
    }

    // CE1.19: before anything leaves, a public repo never gets what looks like a secret key without the owner's yes.
    const hold = isPrivate
      ? null
      : publicSecretHold(link.projectId, tree.files, link.confirmedSecrets);
    if (hold) {
      const detail = `files=${hold.files.length}`;
      throw new GitHubPushError('public_secret', detail, namedFiles(hold.files), hold);
    }
    // The message is as public as the code; a key pasted into a version's summary stays out of any repo.
    const message = scrubSecrets(
      commitMessage(await this.summaries(link, headVersionId), headVersionId),
    ).text;
    const result = await pushTree({
      ...place,
      branch,
      files: tree.files,
      lastPushedPaths: link.lastPushedPaths,
      message,
      expectedHead: head?.commitSha ?? null,
      keep: tree.keptImages,
      // GC10.1: known before the branch moves, so a crash right after can't make our own commit look like theirs.
      onCommit: async (sha, paths, first) => {
        const patch = first
          ? { syncedCommitSha: sha }
          : { pendingPush: { sha, versionId: headVersionId, paths } };
        await this.links.update(link.id, patch);
        Object.assign(link, patch);
      },
    });
    await this.links.update(link.id, {
      ...settled,
      lastPushedPaths: result.paths,
      pendingPush: null,
      ...(result.commitSha
        ? { lastCommitSha: result.commitSha, syncedCommitSha: result.commitSha }
        : {}),
      ...(result.kind === 'pushed' ? { lastPushedAt: new Date() } : {}),
    });
    this.logger.log(
      `github.push_${result.kind} projectId=${link.projectId} files=${result.paths.length}`,
    );
    return headVersionId;
  }

  /**
   * GC10.1: the branch isn't where we left it, but our last commit may have landed without us hearing back. It's known
   * by the id stored before the push, never by its author or message, which anyone can copy.
   */
  private async adoptPendingPush(
    link: ProjectGitHubLinkEntity,
    reader: RepoReader,
    headSha: string,
  ): Promise<void> {
    const pending = link.pendingPush;
    if (!pending) return;
    const landed =
      headSha === pending.sha || (await reader.compare(pending.sha, headSha))?.status === 'ahead';
    const patch = {
      pendingPush: null,
      ...(landed
        ? {
            syncedCommitSha: pending.sha,
            lastCommitSha: pending.sha,
            lastPushedVersionId: pending.versionId,
            lastPushedPaths: pending.paths,
            lastPushedAt: new Date(),
          }
        : {}),
    };
    await this.links.update(link.id, patch);
    Object.assign(link, patch);
  }

  /** Whether the branch lacks something of the owner's: a file that differs, or one they deleted here. */
  private ownerFilesDiffer(
    link: ProjectGitHubLinkEntity,
    tree: ExportTreeResult,
    inRepo: ReadonlyMap<string, { sha: string }>,
  ): boolean {
    const kept = new Set(tree.keptImages);
    for (const [path, content] of tree.files) {
      const bytes = typeof content === 'string' ? Buffer.from(content) : content;
      if (owned(path) && inRepo.get(path)?.sha !== gitBlobSha(bytes)) return true;
    }
    return link.lastPushedPaths.some(
      (path) => owned(path) && inRepo.has(path) && !tree.files.has(path) && !kept.has(path),
    );
  }

  /**
   * CE5.12: the linking user must still be able to push (someone who left the organisation can't keep pushing
   * through our bot). Asked with the installation token, so no user token is needed; trusted for an hour.
   */
  private async checkAccess(
    link: ProjectGitHubLinkEntity,
    request: GitHubRequest,
    owner: string,
    repo: string,
  ): Promise<void> {
    if (link.accessCheckedAt && Date.now() - link.accessCheckedAt.getTime() < ACCESS_CHECK_MS) {
      return;
    }
    let canPush = false;
    try {
      const response = await request(
        'GET /repos/{owner}/{repo}/collaborators/{username}/permission',
        { owner, repo, username: link.githubLogin },
      );
      const data = response.data as {
        permission?: string;
        user?: { id?: number; permissions?: { push?: boolean } } | null;
      };
      const sameUser = data.user?.id === undefined || data.user.id === link.githubUserId;
      canPush =
        sameUser &&
        (data.user?.permissions?.push ??
          ['admin', 'maintain', 'write'].includes(data.permission ?? ''));
    } catch (error) {
      if (errorStatus(error) !== 404) throw error;
    }
    if (!canPush) throw new GitHubPushError('access_lost', 'no push access');
    const now = new Date();
    link.accessCheckedAt = now;
    await this.links.update(link.id, { accessCheckedAt: now });
  }

  /** CE5.5: the summaries of every version since the last push, oldest first. */
  private async summaries(link: ProjectGitHubLinkEntity, headVersionId: string): Promise<string[]> {
    const head = await this.versions.findOne({
      where: { id: headVersionId },
      select: { id: true, createdAt: true, summary: true },
    });
    if (!head) return [];
    const last = link.lastPushedVersionId
      ? await this.versions.findOne({
          where: { id: link.lastPushedVersionId },
          select: { id: true, createdAt: true },
        })
      : null;
    if (!last) return [head.summary];
    const rows = await this.versions.find({
      where: {
        projectId: link.projectId,
        createdAt: Between(last.createdAt, head.createdAt),
      },
      select: { id: true, summary: true, createdAt: true, externalClient: true },
      order: { createdAt: 'DESC' },
      take: MAX_SUMMARIES,
    });
    const summaries = rows
      // What came in from GitHub is on the branch already.
      .filter((row) => row.createdAt > last.createdAt && row.externalClient !== 'GitHub')
      .toReversed()
      .map((row) => row.summary);
    return summaries;
  }

  /** CE5.7: GitHub's events. Links are keyed by repo id, so a rename only updates the name. */
  async handleWebhook(job: GitHubWebhookJob): Promise<void> {
    const installationId = job.installationId;
    if (job.event === 'installation' && installationId) {
      switch (job.action) {
        case 'created':
          // CE5.2: an install an organisation owner approved, for the member who asked (GC2.2 clears the wait).
          if (job.account && job.userIds.length) {
            const account = job.account;
            const users = await this.userTokens.find({ where: { githubUserId: In(job.userIds) } });
            for (const user of users) {
              // eslint-disable-next-line no-await-in-loop -- one or two users
              await upsertInstallation(this.installations, {
                userId: user.userId,
                installationId,
                accountLogin: account.login,
                accountType: account.type,
                suspendedAt: null,
              });
              // eslint-disable-next-line no-await-in-loop -- as above
              await this.userCache.clearPending(user.userId, [account.login]);
              // eslint-disable-next-line no-await-in-loop -- as above
              await this.linkStates.installationsListed(user.userId, [
                { id: installationId, accountLogin: account.login },
              ]);
            }
          }
          return;
        case 'deleted':
          await this.linkStates.installationRemoved(installationId);
          await this.installations.delete({ installationId });
          return;
        case 'suspend':
          await this.installations.update({ installationId }, { suspendedAt: new Date() });
          await this.linkStates.installationSuspended(installationId);
          return;
        case 'unsuspend':
          await this.installations.update({ installationId }, { suspendedAt: null });
          await this.linkStates.installationUnsuspended(installationId);
          return;
        default:
          return;
      }
    }
    if (job.event === 'installation_repositories' && job.repositories.length) {
      if (job.action === 'removed') {
        await this.linkStates.setProblemWhere({ repoId: In(job.repositories) }, 'repo_removed');
      } else if (job.action === 'added') {
        // GC1.5: the owner gave the app the repo again.
        await this.linkStates.resume({ repoId: In(job.repositories), errorCode: 'repo_removed' });
      }
      return;
    }
    // GC10.1: a commit on the branch we follow, unless it's the one we just made.
    if (job.event === 'push' && job.repo && job.push) {
      const { branch, sha } = job.push;
      const linked = await this.links.find({
        where: { repoId: job.repo.id, defaultBranch: branch },
      });
      for (const link of linked) {
        if (link.syncedCommitSha === sha || link.pendingPush?.sha === sha) continue;
        if (link.status !== 'active' && !isHeld(link)) continue;
        // eslint-disable-next-line no-await-in-loop -- one link per repo, as a rule
        await this.queue.push(link.projectId, { now: true });
      }
      return;
    }
    // GC1.3: the user revoked the app's authorisation on GitHub. Their token is gone; pushes go on (installation).
    if (job.event === 'github_app_authorization' && job.action === 'revoked') {
      if (job.userIds.length) {
        const result = await this.userTokens.delete({ githubUserId: In(job.userIds) });
        this.logger.log(`github.authorization_revoked tokens=${result.affected ?? 0}`);
      }
      return;
    }
    if (job.event === 'repository' && job.repo) {
      const repoId = job.repo.id;
      switch (job.action) {
        case 'deleted':
          await this.linkStates.setProblemWhere({ repoId }, 'repo_deleted');
          return;
        case 'archived':
          await this.linkStates.setProblemWhere({ repoId }, 'repo_archived');
          return;
        case 'unarchived':
          await this.linkStates.resume({ repoId, errorCode: 'repo_archived' });
          return;
        case 'renamed':
        case 'transferred':
          if (job.repo.fullName) {
            await this.links.update({ repoId }, { repoFullName: job.repo.fullName });
          }
          return;
        case 'publicized':
        case 'privatized':
          await this.links.update({ repoId }, { private: job.action === 'privatized' });
          // CE1.19: private again, so the held push may go (it reads the repo again first).
          if (job.action === 'privatized') {
            await this.linkStates.resume({ repoId, errorCode: 'public_secret' });
          }
          return;
        default:
          return;
      }
    }
  }

  /** CE5.10: links paused by a lapsed plan resume (and push the head) once the owner has a plan again. */
  async resumeSweep(): Promise<void> {
    if (!this.app.available) return;
    const paused = await this.links.find({ where: { status: 'paused', errorCode: 'plan' } });
    for (const link of paused) {
      // eslint-disable-next-line no-await-in-loop -- a sweep, one owner at a time
      if (planAllows(await this.entitlements.currentPlan(link.userId), 'githubSync')) {
        // eslint-disable-next-line no-await-in-loop -- as above
        await this.linkStates.resume({ id: link.id });
      }
    }
  }

  private async lock(projectId: string): Promise<(() => Promise<void>) | null> {
    const key = `github:lock:${projectId}`;
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    if ((await this.redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX')) !== 'OK') return null;
    return async () => {
      await this.redis.eval(
        `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`,
        1,
        key,
        token,
      );
    };
  }
}
