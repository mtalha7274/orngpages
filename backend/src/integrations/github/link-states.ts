import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type FindOptionsWhere, type Repository } from 'typeorm';
import {
  type GitHubLinkErrorCode,
  type GitHubLinkHold,
  ProjectGitHubLinkEntity,
} from '../../database/entities';
import { NotificationsService } from '../../notifications/notifications.service';
import { plainError } from './errors';
import { GitHubQueue } from './github-queue';

type LinkWhere = FindOptionsWhere<ProjectGitHubLinkEntity>;

/**
 * The status a problem puts the link in: paused ones resume by themselves or with a Retry. GC0.2: a removed app
 * pauses the link (reinstalling resumes it), it doesn't drop it.
 */
export function statusFor(code: GitHubLinkErrorCode): ProjectGitHubLinkEntity['status'] {
  if (code === 'plan' || code === 'access_lost' || code === 'suspended' || code === 'app_removed') {
    return 'paused';
  }
  if (code === 'repo_removed' || code === 'repo_deleted') return 'disconnected';
  return 'error';
}

/**
 * CE5.8, GITHUB-CONNECT-PLAN GC1.2: a link's problems and resumptions, shared by the api (the card's check with GitHub,
 * GC1.1) and the worker (pushes and webhooks), so both put a link in the same state for the same cause.
 */
@Injectable()
export class GitHubLinkStates {
  private readonly logger = new Logger('github');

  constructor(
    private readonly queue: GitHubQueue,
    private readonly notifications: NotificationsService,
    @InjectRepository(ProjectGitHubLinkEntity)
    private readonly links: Repository<ProjectGitHubLinkEntity>,
  ) {}

  /**
   * Plain words on the card, and one notification per new problem. `file`: the file GitHub refused (GC7.1). `hold`: what
   * the owner has to decide (CE1.19).
   */
  async setProblem(
    link: ProjectGitHubLinkEntity,
    code: GitHubLinkErrorCode,
    file: string | null = null,
    hold: GitHubLinkHold | null = null,
  ): Promise<void> {
    const status = statusFor(code);
    const lastError = plainError(code, link.defaultBranch, file);
    const notify = link.notifiedErrorCode !== code;
    await this.links.update(link.id, {
      status,
      errorCode: code,
      lastError,
      hold,
      ...(notify ? { notifiedErrorCode: code } : {}),
    });
    if (notify) {
      await this.notifications
        .create(link.userId, link.projectId, 'GITHUB_SYNC_FAILED', {
          code,
          repo: link.repoFullName,
          message: lastError,
        })
        .catch((error: unknown) =>
          this.logger.warn(`github.notify_failed projectId=${link.projectId} ${String(error)}`),
        );
    }
  }

  /**
   * GC7.6: GitHub failed again but the job keeps retrying. The card says so (the link stays active, so the retries
   * go on), without a notification; the next good push clears it.
   */
  async showTransient(link: ProjectGitHubLinkEntity): Promise<void> {
    await this.links.update(link.id, {
      errorCode: 'unavailable',
      lastError: plainError('unavailable', link.defaultBranch),
    });
  }

  async setProblemWhere(where: LinkWhere, code: GitHubLinkErrorCode): Promise<number> {
    // Links already in this state aren't touched again.
    const found = (await this.links.find({ where })).filter((link) => link.errorCode !== code);
    for (const link of found) {
      // eslint-disable-next-line no-await-in-loop -- a handful of links per installation or repo
      await this.setProblem(link, code);
    }
    return found.length;
  }

  /** Active again, and pushed at once. `patch`: e.g. the new installation after a reinstall. */
  async resume(where: LinkWhere, patch: Partial<ProjectGitHubLinkEntity> = {}): Promise<number> {
    const found = await this.links.find({ where });
    for (const link of found) {
      // eslint-disable-next-line no-await-in-loop -- a handful of links
      await this.links.update(link.id, {
        ...patch,
        status: 'active',
        errorCode: null,
        lastError: null,
        notifiedErrorCode: null,
        hold: null,
        // A different installation or repo access: confirm push access again.
        accessCheckedAt: null,
      });
      // eslint-disable-next-line no-await-in-loop -- as above
      await this.queue.push(link.projectId, { now: true });
    }
    return found.length;
  }

  /** GC1.2: the app was uninstalled (webhook or GC1.1). `userId`: only that user's links. */
  installationRemoved(installationId: number, userId?: string): Promise<number> {
    return this.setProblemWhere({ installationId, ...(userId ? { userId } : {}) }, 'app_removed');
  }

  installationSuspended(installationId: number, userId?: string): Promise<number> {
    return this.setProblemWhere(
      { installationId, status: 'active', ...(userId ? { userId } : {}) },
      'suspended',
    );
  }

  installationUnsuspended(installationId: number, userId?: string): Promise<number> {
    return this.resume({ installationId, errorCode: 'suspended', ...(userId ? { userId } : {}) });
  }

  /**
   * GC0.2: reinstalling resumes a link paused by `app_removed` on the same account (the repo's owner), now through
   * the new installation. A repo the new install can't see fails its push with `repo_removed`, as it should.
   */
  async installationsListed(
    userId: string,
    installations: { id: number; accountLogin: string }[],
  ): Promise<number> {
    if (!installations.length) return 0;
    const paused = await this.links.find({ where: { userId, errorCode: 'app_removed' } });
    let resumed = 0;
    for (const link of paused) {
      const owner = link.repoFullName.split('/')[0]?.toLowerCase();
      const match =
        installations.find((item) => item.id === link.installationId) ??
        installations.find((item) => item.accountLogin.toLowerCase() === owner);
      if (!match) continue;
      // eslint-disable-next-line no-await-in-loop -- a handful of links
      resumed += await this.resume({ id: link.id }, { installationId: match.id });
    }
    return resumed;
  }
}
