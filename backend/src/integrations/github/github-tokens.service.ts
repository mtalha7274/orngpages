import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { GitHubReturnTo } from '@repo/shared';
import type Redis from 'ioredis';
import type { Repository } from 'typeorm';
import { GitHubUserTokenEntity } from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { open, seal } from '../../secrets/site-secrets.crypto';
import { describeError } from './errors';
import { GitHubAppService, type GitHubUserTokens } from './github-app.service';

/** What a connect started with (CE5.2): the state is bound to this user and project. */
export interface GitHubConnectState {
  userId: string;
  projectId: string;
  /** GITHUB-CONNECT-PLAN GC2.3: where the flow started (the Code view when missing). */
  returnTo?: GitHubReturnTo;
}

const STATE_TTL_SECONDS = 10 * 60;
/** Refresh a user token this long before it runs out. */
const REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * CE5.2: the one-time `state` of a connect. Random, stored in Redis for 10 minutes, bound to the user and project, and
 * taken (GETDEL) on first use, so it can never be replayed.
 */
@Injectable()
export class GitHubStateStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async create(value: GitHubConnectState): Promise<string> {
    const state = randomBytes(32).toString('base64url');
    await this.redis.set(`github:state:${state}`, JSON.stringify(value), 'EX', STATE_TTL_SECONDS);
    return state;
  }

  /** The state's owner, once; null for a missing, expired or already used state. */
  async consume(state: string): Promise<GitHubConnectState | null> {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(state)) return null;
    const raw = await this.redis.getdel(`github:state:${state}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as GitHubConnectState;
      if (typeof parsed.userId !== 'string' || typeof parsed.projectId !== 'string') return null;
      return {
        userId: parsed.userId,
        projectId: parsed.projectId,
        returnTo: parsed.returnTo === 'settings' ? 'settings' : 'code',
      };
    } catch {
      return null;
    }
  }
}

/**
 * CE5.1: the user's GitHub authorisation, sealed with the site secrets' master keys (AAD `github:<userId>:<keyVersion>`).
 * Refreshed (and re-sealed with the current key) when it's about to run out.
 */
@Injectable()
export class GitHubTokensService {
  private readonly logger = new Logger('github');

  constructor(
    private readonly app: GitHubAppService,
    @InjectRepository(GitHubUserTokenEntity)
    private readonly tokens: Repository<GitHubUserTokenEntity>,
  ) {}

  async save(
    userId: string,
    github: { id: number; login: string },
    tokens: GitHubUserTokens,
  ): Promise<void> {
    const sealed = seal(this.app.master!, 'github', userId, JSON.stringify(tokens));
    const existing = await this.tokens.findOne({ where: { userId } });
    const row = this.tokens.create({
      ...(existing ? { id: existing.id } : {}),
      userId,
      githubUserId: github.id,
      githubLogin: github.login,
      ...sealed,
      refreshExpiresAt: tokens.refreshExpiresAt ? new Date(tokens.refreshExpiresAt) : null,
    });
    await this.tokens.save(row);
  }

  find(userId: string): Promise<GitHubUserTokenEntity | null> {
    return this.tokens.findOne({ where: { userId } });
  }

  /** A usable access token for the user, refreshed if needed; null when they haven't connected or it lapsed. */
  async accessToken(
    userId: string,
  ): Promise<{ token: string; githubUserId: number; login: string } | null> {
    const row = await this.find(userId);
    if (!row || !this.app.master) return null;
    let tokens: GitHubUserTokens;
    try {
      tokens = JSON.parse(open(this.app.master, 'github', userId, row)) as GitHubUserTokens;
    } catch {
      this.logger.warn(`github.token_unreadable userId=${userId}`);
      return null;
    }
    const expires = tokens.accessExpiresAt ? Date.parse(tokens.accessExpiresAt) : Infinity;
    if (expires - REFRESH_MARGIN_MS < Date.now()) {
      if (!tokens.refreshToken) return null;
      try {
        tokens = await this.app.refresh(tokens.refreshToken);
      } catch (error) {
        // An expired or revoked refresh token: the user connects again.
        this.logger.warn(`github.token_refresh_failed userId=${userId} ${describeError(error)}`);
        await this.tokens.delete({ userId });
        return null;
      }
      await this.save(userId, { id: row.githubUserId, login: row.githubLogin }, tokens);
    }
    return { token: tokens.accessToken, githubUserId: row.githubUserId, login: row.githubLogin };
  }

  /** GC5: the GitHub username changed (display only; ids are what count). */
  async rename(userId: string, login: string): Promise<void> {
    await this.tokens.update({ userId }, { githubLogin: login });
  }

  async remove(userId: string): Promise<void> {
    await this.tokens.delete({ userId });
  }
}
