import { Inject, Injectable } from '@nestjs/common';
import type { GitHubPendingApprovalDto } from '@repo/shared';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';

/** GITHUB-CONNECT-PLAN GC1.1: GitHub's list of installations is read at most this often per user. */
export const RECONCILE_EVERY_SECONDS = 60;
/** What the last read said about each installation's repo access (`all` or `selected`). */
const SELECTION_TTL_SECONDS = 24 * 60 * 60;
/** GC2.2: an install request nobody approved is forgotten after 30 days. */
export const PENDING_TTL_SECONDS = 30 * 24 * 60 * 60;

export type RepositorySelection = 'all' | 'selected';

/**
 * Per-user GitHub facts kept in Redis rather than tables: when the installations were last checked (GC1.1), each
 * installation's repo access, and organisation installs waiting for an owner (GC2.2).
 */
@Injectable()
export class GitHubUserCache {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** True when the installations are due a check, and claims it for the next minute. */
  async claimReconcile(userId: string): Promise<boolean> {
    const set = await this.redis.set(
      `github:reconciled:${userId}`,
      '1',
      'EX',
      RECONCILE_EVERY_SECONDS,
      'NX',
    );
    return set === 'OK';
  }

  /** GC11.1: the card looks for new commits on a project's branch at most once a minute. */
  async claimBranchCheck(projectId: string): Promise<boolean> {
    const key = `github:branch_checked:${projectId}`;
    return (await this.redis.set(key, '1', 'EX', RECONCILE_EVERY_SECONDS, 'NX')) === 'OK';
  }

  /** After a forced check (connect, create, link), the next card open needn't ask again. */
  async markReconciled(userId: string): Promise<void> {
    await this.redis.set(`github:reconciled:${userId}`, '1', 'EX', RECONCILE_EVERY_SECONDS);
  }

  async saveSelections(
    userId: string,
    selections: Record<number, RepositorySelection>,
  ): Promise<void> {
    await this.redis.set(
      `github:selection:${userId}`,
      JSON.stringify(selections),
      'EX',
      SELECTION_TTL_SECONDS,
    );
  }

  async selections(userId: string): Promise<Record<string, RepositorySelection>> {
    const raw = await this.redis.get(`github:selection:${userId}`);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Record<string, RepositorySelection>;
    } catch {
      return {};
    }
  }

  /** GC2.2: `accountLogin` is '' when GitHub didn't say which organisation. */
  async addPending(userId: string, accountLogin: string): Promise<void> {
    const key = `github:pending:${userId}`;
    await this.redis.hset(
      key,
      accountLogin.toLowerCase(),
      JSON.stringify({ accountLogin, requestedAt: new Date().toISOString() }),
    );
    await this.redis.expire(key, PENDING_TTL_SECONDS);
  }

  async pending(userId: string): Promise<GitHubPendingApprovalDto[]> {
    const rows = await this.redis.hgetall(`github:pending:${userId}`);
    const oldest = Date.now() - PENDING_TTL_SECONDS * 1000;
    const pending: GitHubPendingApprovalDto[] = [];
    for (const raw of Object.values(rows ?? {})) {
      try {
        const row = JSON.parse(raw) as GitHubPendingApprovalDto;
        if (Date.parse(row.requestedAt) > oldest) pending.push(row);
      } catch {
        // A damaged entry is skipped.
      }
    }
    return pending.toSorted((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  }

  /** Clears the requests for these accounts; `unknownToo`: also one whose organisation wasn't known. */
  async clearPending(userId: string, accountLogins: string[], unknownToo = true): Promise<void> {
    const fields = [
      ...(unknownToo ? [''] : []),
      ...accountLogins.map((login) => login.toLowerCase()),
    ];
    if (fields.length) await this.redis.hdel(`github:pending:${userId}`, ...fields);
  }

  /** GC6.2: the user forgot their GitHub sign-in. */
  async forget(userId: string): Promise<void> {
    await this.redis.del(
      `github:reconciled:${userId}`,
      `github:selection:${userId}`,
      `github:pending:${userId}`,
    );
  }
}
