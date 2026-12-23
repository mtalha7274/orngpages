import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { BackendConnectResult } from '@repo/shared/backend';
import type Redis from 'ioredis';
import { Not, type Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { ProjectBackendEntity, SupabaseConnectionEntity } from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { open, seal } from '../../secrets/site-secrets.crypto';
import {
  authorizeUrl,
  describeSupabaseError,
  exchangeCode,
  refreshTokens,
  revokeTokens,
  SupabaseApi,
  SupabaseApiError,
  type SupabaseTokens,
} from './supabase-api';
import { SupabaseAppService } from './supabase-app.service';

/** How long the owner has on Supabase's page (they may be signing up there). */
const STATE_TTL_SECONDS = 30 * 60;
/** Refresh a token this long before it runs out. */
const REFRESH_MARGIN_MS = 5 * 60_000;
const REFRESH_LOCK_MS = 30_000;
const REFRESH_POLL_MS = 250;
/** The sealed value's scope in its additional data (`supabase:<connection id>:<key version>`). */
const SCOPE = 'supabase';
const RELEASE_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;

/** What a connect started with: bound to this person and project (none after sign-up, EB6.8), used once. */
export interface PendingSupabaseConnect {
  userId: string;
  projectId: string | null;
  verifier: string;
  returnTo: BackendConnectResult['returnTo'];
}

const stateKey = (state: string) => `supabase:state:${state}`;
const refreshKey = (id: string) => `supabase:refresh:${id}`;

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * EXTERNAL-BACKEND-PLAN EB2.1: owners' approvals on Supabase: the one-time state and PKCE verifier of a connect, the
 * sealed tokens, and one refresh at a time (a refresh token may work only once).
 */
@Injectable()
export class SupabaseConnectionsService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly app: SupabaseAppService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectRepository(SupabaseConnectionEntity)
    private readonly connections: Repository<SupabaseConnectionEntity>,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
  ) {}

  /** The address of Supabase's approval page for this person and project. */
  async start(
    input: Omit<PendingSupabaseConnect, 'verifier'> & { organizationSlug?: string },
  ): Promise<string> {
    const { settings } = this.app.require();
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const pending: PendingSupabaseConnect = {
      userId: input.userId,
      projectId: input.projectId,
      returnTo: input.returnTo,
      verifier,
    };
    await this.redis.set(stateKey(state), JSON.stringify(pending), 'EX', STATE_TTL_SECONDS);
    return authorizeUrl({
      clientId: settings.clientId,
      redirectUri: this.app.redirectUri,
      state,
      challenge: createHash('sha256').update(verifier).digest('base64url'),
      organizationSlug: input.organizationSlug,
    });
  }

  /** What the state was made for, once; null for a missing, expired or already used one. */
  async take(state: string): Promise<PendingSupabaseConnect | null> {
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(state)) return null;
    const raw = await this.redis.getdel(stateKey(state));
    return raw ? (JSON.parse(raw) as PendingSupabaseConnect) : null;
  }

  /** Swaps the code for tokens and stores the approval (one per person and organization). */
  async finish(pending: PendingSupabaseConnect, code: string): Promise<SupabaseConnectionEntity> {
    const { settings } = this.app.require();
    const tokens = await exchangeCode(settings, {
      code,
      verifier: pending.verifier,
      redirectUri: this.app.redirectUri,
    });
    const [organization] = await new SupabaseApi(async () => tokens.accessToken).organizations();
    if (!organization) {
      throw new SupabaseApiError('refused', 'the approval doesn’t cover any organization.');
    }
    const existing = await this.connections.findOne({
      where: { userId: pending.userId, organizationSlug: organization.slug },
    });
    const id = existing?.id ?? uuidv7();
    await this.connections.save(
      this.connections.create({
        id,
        userId: pending.userId,
        organizationSlug: organization.slug,
        organizationName: organization.name,
        status: 'ok',
        ...this.sealed(id, tokens),
      }),
    );
    // Projects waiting for this approval are looked at again on their next visit.
    await this.backends.update(
      { connectionId: id, status: 'revoked' },
      { status: 'unreachable', lastCheckedAt: null, lastError: null },
    );
    return this.connections.findOneByOrFail({ id });
  }

  find(id: string, userId: string): Promise<SupabaseConnectionEntity | null> {
    return this.connections.findOne({ where: { id, userId } });
  }

  list(userId: string): Promise<SupabaseConnectionEntity[]> {
    return this.connections.find({ where: { userId }, order: { createdAt: 'ASC' } });
  }

  /** Supabase as the owner who approved this connection. */
  api(connectionId: string): SupabaseApi {
    this.app.require();
    let last: string | null = null;
    return new SupabaseApi(async (refused) => {
      last = await this.accessToken(connectionId, refused ? last : null);
      return last;
    });
  }

  /** Runs `work` as the owner; an approval that ended is remembered, so every page and tool says so at once. */
  async use<T>(connectionId: string, work: (api: SupabaseApi) => Promise<T>): Promise<T> {
    try {
      return await work(this.api(connectionId));
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'revoked') {
        await this.markRevoked(connectionId);
      }
      throw error;
    }
  }

  /**
   * Lets go of an approval no project uses any more: given back to Supabase (best effort) and deleted here. Kept while
   * another project needs it.
   */
  async release(connectionId: string, options: { force?: boolean } = {}): Promise<void> {
    if (!options.force && (await this.backends.exists({ where: { connectionId } }))) return;
    const row = await this.connections.findOne({ where: { id: connectionId } });
    if (!row) return;
    const settings = this.app.settings;
    const tokens = this.tokensOf(row);
    if (settings && tokens?.refreshToken) {
      try {
        await revokeTokens(settings, tokens.refreshToken);
      } catch (error) {
        this.logger.warn(`supabase.revoke_failed ${describeSupabaseError(error)}`);
      }
    }
    await this.connections.delete({ id: connectionId });
  }

  private sealed(id: string, tokens: SupabaseTokens) {
    return seal(this.app.require().master, SCOPE, id, JSON.stringify(tokens));
  }

  private tokensOf(row: SupabaseConnectionEntity): SupabaseTokens | null {
    if (!this.app.master) return null;
    try {
      return JSON.parse(open(this.app.master, SCOPE, row.id, row)) as SupabaseTokens;
    } catch {
      this.logger.error(`supabase.token_unreadable connectionId=${row.id}`);
      return null;
    }
  }

  private async markRevoked(connectionId: string): Promise<void> {
    await this.connections.update({ id: connectionId }, { status: 'revoked' });
    await this.backends.update(
      { connectionId, status: Not('gone') },
      { status: 'revoked', lastError: null },
    );
  }

  private async current(connectionId: string): Promise<SupabaseTokens> {
    const row = await this.connections.findOne({ where: { id: connectionId } });
    const tokens = row && row.status === 'ok' ? this.tokensOf(row) : null;
    if (!tokens) throw new SupabaseApiError('revoked', 'The approval on Supabase ended.');
    return tokens;
  }

  /** A token that works for at least a few minutes. `refused` is one Supabase just answered 401 to. */
  private async accessToken(connectionId: string, refused: string | null): Promise<string> {
    const usable = (tokens: SupabaseTokens) =>
      tokens.accessToken !== refused &&
      Date.parse(tokens.accessExpiresAt) - REFRESH_MARGIN_MS > Date.now();
    const tokens = await this.current(connectionId);
    if (usable(tokens)) return tokens.accessToken;

    const key = refreshKey(connectionId);
    const lock = randomBytes(16).toString('hex');
    const until = Date.now() + REFRESH_LOCK_MS;
    /* eslint-disable no-await-in-loop -- waits for whoever is refreshing */
    while ((await this.redis.set(key, lock, 'PX', REFRESH_LOCK_MS, 'NX')) !== 'OK') {
      // Someone else is refreshing: their tokens are ours too.
      if (Date.now() > until) throw new SupabaseApiError('busy', 'Supabase isn’t answering.');
      await pause(REFRESH_POLL_MS);
      const theirs = await this.current(connectionId);
      if (usable(theirs)) return theirs.accessToken;
    }
    /* eslint-enable no-await-in-loop */
    try {
      const latest = await this.current(connectionId);
      if (usable(latest)) return latest.accessToken;
      if (!latest.refreshToken) {
        throw new SupabaseApiError('revoked', 'The approval on Supabase ended.');
      }
      const fresh = await refreshTokens(this.app.require().settings, latest.refreshToken);
      await this.connections.update({ id: connectionId }, this.sealed(connectionId, fresh));
      return fresh.accessToken;
    } finally {
      await this.redis.eval(RELEASE_LOCK, 1, key, lock);
    }
  }
}
