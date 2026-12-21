import { randomBytes } from 'node:crypto';
import { MCP_SCOPE_IDS, MCP_SCOPES, type McpScope, parseMcpScopes } from '@repo/shared/mcp';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { type DataSource, In, IsNull, type Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { EventBus } from '../../events/event-bus.service';
import { AppConfigService } from '../../config/app-config.service';
import {
  McpClientEntity,
  McpGrantEntity,
  McpGrantProjectEntity,
  McpTokenEntity,
  ProjectEntity,
  UserEntity,
} from '../../database/entities';
import type { AccountFeature } from '@repo/shared';
import { AccountFeaturesService } from '../../features/account-features.service';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { ProjectAccess, type ProjectGrant } from '../../edition/ports';
import { reachesOverMcp } from '../server/project-access';
import { bearerChallenge } from '../mcp-challenge';
import { McpRateLimiter } from '../mcp-rate-limiter';
import { mcpUrls } from '../mcp-urls';
import { OAuthClientsService } from './oauth-clients.service';
import { OAuthError } from './oauth-error';
import { isValidChallenge, verifyPkce } from './pkce';
import { redirectUriMatches } from './redirect-uri';
import { hashToken, looksLike, newToken, TOKEN_TTL_MS } from './tokens';

/** A pending `/authorize` request, kept in Redis while the owner looks at the consent page. */
interface PendingRequest {
  clientRowId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: McpScope[];
  state: string | null;
  nonce: string;
  /** Bound on the first consent page view: nobody else can open or approve it after that. */
  userId: string | null;
}

/** An authorization code, single use, kept for a minute. */
interface PendingCode {
  grantId: string;
  clientRowId: string;
  redirectUri: string;
  codeChallenge: string;
}

/** What a valid access token stands for, per call (MCP-SERVER-PLAN 4.3). */
export interface McpAuth {
  userId: string;
  grantId: string;
  clientName: string;
  scopes: McpScope[];
  /** Null when the grant covers every project. */
  projectIds: string[] | null;
  /**
   * MCP-SERVER-PLAN MC12.5: how this app asks again for a permission it lacks. `http`: an HTTP 403
   * `insufficient_scope` (Claude, Cursor, VS Code). `tool`: a tool error with `_meta["mcp/www_authenticate"]` (ChatGPT).
   */
  stepUp: 'http' | 'tool';
  /** The account's features, for the tools only some accounts have. */
  features?: readonly AccountFeature[];
}

function isChatGpt(uri: string): boolean {
  try {
    return new URL(uri).hostname === 'chatgpt.com';
  } catch {
    return false;
  }
}

/** MC12.5: ChatGPT, by its metadata document or its redirect host, reads step-up from the tool result. */
export function stepUpStyle(
  client: Pick<McpClientEntity, 'clientId' | 'redirectUris'>,
): 'http' | 'tool' {
  return isChatGpt(client.clientId) || client.redirectUris.some(isChatGpt) ? 'tool' : 'http';
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

const REQUEST_TTL_S = 600;
/** MC12.4: token requests a minute for one connection (a client refreshes about once an hour). */
export const TOKENS_PER_GRANT_MINUTE = 60;
const CODE_TTL_S = TOKEN_TTL_MS.code / 1000;
const MAX_STATE = 1_000;
/** Known apps (by redirect host) shown without "unverified" on the consent page. */
// MC12.8: Claude's hosted apps call back on claude.ai only (claude.com isn't a callback host).
// MCP-FIRST-PLAN MF3.6: Antigravity calls back on `https://antigravity.google/oauth-callback`.
const KNOWN_REDIRECT_HOSTS = new Set([
  'claude.ai',
  'chatgpt.com',
  'vscode.dev',
  'antigravity.google',
]);
const KNOWN_CLIENT_IDS = new Set(['https://claude.ai/oauth/claude-code-client-metadata']);
/** MC12.8: ChatGPT's metadata documents, `…/oauth/client.json` or `…/oauth/{callback_id}/client.json`. */
const CHATGPT_CLIENT_ID = /^https:\/\/chatgpt\.com\/oauth\/(?:[A-Za-z0-9_-]+\/)?client\.json$/;

/** Whether the consent page shows the app as known (no "unverified"): by its client id or where it calls back. */
export function isKnownApp(clientId: string, redirectHost: string): boolean {
  return (
    KNOWN_CLIENT_IDS.has(clientId) ||
    CHATGPT_CLIENT_ID.test(clientId) ||
    KNOWN_REDIRECT_HOSTS.has(redirectHost)
  );
}

/** MF3.4: how long "connecting from project X" is kept. */
export const CONNECTING_TTL_S = 15 * 60;

function connectingKey(userId: string): string {
  return `mcp:connecting:${userId}`;
}

/** MC12.5: how long a permission a tool asked for is offered on the app's next consent page. */
export const STEP_UP_TTL_S = 15 * 60;

/** MC12.5: the permissions a tool asked this owner for, through this app (one client id can serve every ChatGPT user). */
function stepUpKey(userId: string, clientRowId: string): string {
  return `mcp:stepup:${userId}:${clientRowId}`;
}

/** MC12.5: what the consent page offered this connection and the owner left off. A tool doesn't ask for those again. */
function declinedKey(grantId: string): string {
  return `mcp:declined:${grantId}`;
}

function randomId(): string {
  return randomBytes(24).toString('base64url');
}

/**
 * MCP-SERVER-PLAN 4.2: our OAuth 2.1 authorization server for MCP clients. Authorization code with PKCE (S256), public
 * clients, per-project grants, hashed tokens, refresh rotation with reuse detection, revocation.
 */
@Injectable()
export class McpOAuthService {
  private readonly logger = new Logger(McpOAuthService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(McpGrantEntity) private readonly grants: Repository<McpGrantEntity>,
    @InjectRepository(McpTokenEntity) private readonly tokens: Repository<McpTokenEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly clients: OAuthClientsService,
    private readonly features: AccountFeaturesService,
    private readonly config: AppConfigService,
    private readonly limiter: McpRateLimiter,
    private readonly events: EventBus,
    private readonly access: ProjectAccess,
  ) {}

  /**
   * TEAMS-PLAN TM1.2: the projects someone shared with this account that its AI can reach (a Developer's), for the
   * consent page and the grant's picked projects.
   */
  private async sharedReachable(userId: string): Promise<ProjectGrant[]> {
    return (await this.access.shared(userId)).filter(reachesOverMcp);
  }

  /**
   * `GET /oauth/authorize`. A bad client or redirect URI throws `OAuthError` with `status` 400 and must be shown as a
   * page (never redirected). Anything else wrong is a redirect back with the error; a good request becomes a pending
   * request and the dashboard's consent page.
   */
  async authorize(query: Record<string, unknown>): Promise<{ redirect: string }> {
    const clientId = typeof query.client_id === 'string' ? query.client_id : '';
    const client = await this.clients.resolve(clientId);
    if (!client) {
      throw new OAuthError(
        'invalid_client',
        "This app isn't known. Connect it again from the app.",
      );
    }
    const redirectUri = typeof query.redirect_uri === 'string' ? query.redirect_uri : '';
    if (!redirectUriMatches(client.redirectUris, redirectUri)) {
      throw new OAuthError(
        'invalid_redirect_uri',
        "The app's return address doesn't match its registration.",
      );
    }
    const state = typeof query.state === 'string' ? query.state.slice(0, MAX_STATE) : null;
    const back = (error: string, description: string) => ({
      redirect: this.redirectWith(redirectUri, { error, error_description: description, state }),
    });
    if (query.response_type !== 'code') {
      return back('unsupported_response_type', 'Only response_type=code is supported.');
    }
    if (!isValidChallenge(query.code_challenge, query.code_challenge_method)) {
      return back('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
    }
    if (query.resource !== undefined && !this.isOurResource(query.resource)) {
      return back('invalid_target', 'This server only issues tokens for its own MCP endpoint.');
    }
    const asked = parseMcpScopes(typeof query.scope === 'string' ? query.scope : '');
    // No scope (or only ones we don't know, like offline_access): the default set, as the metadata advertises.
    const scopes: McpScope[] =
      asked.length > 0 ? asked : ['projects:read', 'projects:write', 'projects:publish'];
    const id = randomId();
    const pending: PendingRequest = {
      clientRowId: client.id,
      redirectUri,
      codeChallenge: query.code_challenge,
      scopes,
      state,
      nonce: randomId(),
      userId: null,
    };
    await this.redis.set(`mcp:authz:${id}`, JSON.stringify(pending), 'EX', REQUEST_TTL_S);
    return { redirect: `${mcpUrls(this.config).issuer}/oauth/authorize?request=${id}` };
  }

  /** `GET /oauth/consent/:id` for the signed-in owner: what the page shows. Binds the request to them. */
  async consentView(requestId: string, userId: string) {
    const { pending, client } = await this.pending(requestId, userId);
    const available = await this.features.has(userId, 'mcp');
    const [own, shared] = await Promise.all([
      this.projects.find({
        where: { userId, deletedAt: IsNull() },
        select: { id: true, name: true, status: true },
        order: { updatedAt: 'DESC' },
      }),
      this.sharedReachable(userId),
    ]);
    const projects = [
      ...own.map((project) => ({ id: project.id, name: project.name, status: project.status })),
      ...shared.map((grant) => ({
        id: grant.project.id,
        name: grant.project.name,
        status: grant.project.status,
        sharedBy: grant.ownerName ?? 'Another account',
      })),
    ];
    const redirectHost = this.redirectHost(pending.redirectUri);
    // MF3.4: the project the owner opened the connect card from, pre-ticked (only if it's still theirs).
    const connecting = await this.redis.get(connectingKey(userId));
    return {
      available,
      nonce: pending.nonce,
      client: {
        name: client.name,
        logoUri: client.logoUri,
        clientUri: client.clientUri,
        redirectHost,
        verified: isKnownApp(client.clientId, redirectHost),
      },
      scopes: pending.scopes.map((id) => ({ id, label: MCP_SCOPES[id].label })),
      projects,
      preselectedProjectIds:
        connecting && projects.some((project) => project.id === connecting) ? [connecting] : [],
    };
  }

  /**
   * MCP-FIRST-PLAN MF3.4: the owner opened the connect card in this project's builder. For 15 minutes the consent page
   * pre-ticks it (they can untick it). Only their own, live project; false otherwise.
   */
  async rememberConnectingProject(userId: string, projectId: string): Promise<boolean> {
    const project = await this.projects.findOne({
      where: { id: projectId, userId, deletedAt: IsNull() },
      select: { id: true },
    });
    // TEAMS-PLAN TM1.2: or one shared with them that their AI can reach.
    const grant = project ? null : await this.access.grant(userId, projectId);
    if (!project && !(grant && reachesOverMcp(grant))) return false;
    await this.redis.set(connectingKey(userId), projectId, 'EX', CONNECTING_TTL_S);
    return true;
  }

  /** `POST /oauth/consent/:id`: Allow (with the scopes and projects picked) or Deny. Returns where to send the browser. */
  async decide(
    requestId: string,
    userId: string,
    body: {
      nonce: string;
      approve: boolean;
      scopes?: McpScope[];
      projectIds?: string[];
      allProjects?: boolean;
    },
  ): Promise<{ redirectTo: string }> {
    const { pending, client } = await this.pending(requestId, userId);
    if (body.nonce !== pending.nonce) {
      throw new NotFoundException();
    }
    // Single use from here on, whatever the answer.
    await this.redis.del(`mcp:authz:${requestId}`);
    const iss = { state: pending.state };
    if (!body.approve) {
      return {
        redirectTo: this.redirectWith(pending.redirectUri, {
          error: 'access_denied',
          error_description: 'The owner said no.',
          ...iss,
        }),
      };
    }
    if (!(await this.features.has(userId, 'mcp'))) {
      throw new OAuthError(
        'access_denied',
        "Connecting AI tools isn't available for this account yet.",
        403,
      );
    }
    // Only scopes that were asked for, never more (a narrower set is fine); builder:chat only when ticked.
    const scopes = (body.scopes ?? pending.scopes).filter((scope) =>
      pending.scopes.includes(scope),
    );
    if (scopes.length === 0) {
      throw new OAuthError('invalid_scope', 'Pick at least one permission.');
    }
    const allProjects = body.allProjects === true;
    const projectIds = allProjects ? [] : [...new Set(body.projectIds ?? [])];
    if (!allProjects) {
      if (projectIds.length === 0) {
        throw new OAuthError('invalid_request', 'Pick at least one project.');
      }
      const owned = await this.projects.find({
        where: { id: In(projectIds), userId, deletedAt: IsNull() },
        select: { id: true },
      });
      // TEAMS-PLAN TM1.2: the rest must be shared with them, and reachable by their AI.
      const reachable = new Set([
        ...owned.map((project) => project.id),
        ...(owned.length === projectIds.length
          ? []
          : (await this.sharedReachable(userId)).map((grant) => grant.project.id)),
      ]);
      if (!projectIds.every((id) => reachable.has(id))) {
        throw new NotFoundException();
      }
    }
    const grant = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.getRepository(McpGrantEntity).save(
        manager.getRepository(McpGrantEntity).create({
          userId,
          clientId: client.id,
          scopes,
          allProjects,
        }),
      );
      if (projectIds.length > 0) {
        await manager
          .getRepository(McpGrantProjectEntity)
          .insert(projectIds.map((projectId) => ({ grantId: saved.id, projectId })));
      }
      return saved;
    });
    // MC12.5: the step-up is answered; what the owner left off isn't asked for again on this connection.
    await this.redis.del(stepUpKey(userId, client.id));
    const declined = pending.scopes.filter((scope) => !scopes.includes(scope));
    if (declined.length > 0) {
      await this.redis
        .multi()
        .sadd(declinedKey(grant.id), ...declined)
        .expire(declinedKey(grant.id), TOKEN_TTL_MS.refresh / 1000)
        .exec();
    }
    const code = newToken('code');
    const pendingCode: PendingCode = {
      grantId: grant.id,
      clientRowId: client.id,
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
    };
    await this.redis.set(
      `mcp:code:${hashToken(code).toString('hex')}`,
      JSON.stringify(pendingCode),
      'EX',
      CODE_TTL_S,
    );
    this.logger.log(`mcp.grant.created grantId=${grant.id} userId=${userId} client=${client.id}`);
    await this.announce(userId, grant.id);
    return { redirectTo: this.redirectWith(pending.redirectUri, { code, ...iss }) };
  }

  /** `POST /oauth/token`: `authorization_code` or `refresh_token`. */
  async token(body: Record<string, unknown>): Promise<TokenResponse> {
    const client = await this.clients.resolve(
      typeof body.client_id === 'string' ? body.client_id : '',
    );
    if (!client) {
      throw new OAuthError('invalid_client', 'Unknown client.', 401);
    }
    if (body.resource !== undefined && !this.isOurResource(body.resource)) {
      throw new OAuthError('invalid_target', 'Tokens are only issued for this MCP endpoint.');
    }
    if (body.grant_type === 'authorization_code') {
      return this.exchangeCode(client, body);
    }
    if (body.grant_type === 'refresh_token') {
      return this.refresh(client, body);
    }
    throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  /** `POST /oauth/revoke` (RFC 7009): always succeeds; a refresh token takes its family with it. */
  async revoke(raw: unknown): Promise<void> {
    if (!looksLike(raw, 'access') && !looksLike(raw, 'refresh')) return;
    const token = await this.tokens.findOne({ where: { tokenHash: hashToken(raw) } });
    if (!token) return;
    const now = new Date();
    if (token.kind === 'refresh') {
      await this.tokens.update(
        { familyId: token.familyId, revokedAt: IsNull() },
        { revokedAt: now },
      );
    } else {
      await this.tokens.update({ id: token.id }, { revokedAt: now });
    }
  }

  /** Connected apps' Revoke: the grant and every token it has, at once. */
  async revokeGrant(grantId: string, userId: string): Promise<boolean> {
    const result = await this.grants.update(
      { id: grantId, userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    // Only this owner's grant: someone else's id changes nothing.
    if ((result.affected ?? 0) === 0) return false;
    await this.tokens.update({ grantId, revokedAt: IsNull() }, { revokedAt: new Date() });
    await this.announce(userId, grantId);
    return true;
  }

  /**
   * MCP-SERVER-PLAN MC12.5: the challenge a tool result carries when the connection lacks `scope`, for hosts that step
   * up from it (ChatGPT). It names every permission the connection has plus the missing one, so the new connection
   * doesn't lose any, and the consent page offers the missing one even if the app asks for its usual set. Null when
   * the owner already left it off this connection.
   */
  async stepUpChallenge(
    auth: Pick<McpAuth, 'userId' | 'grantId' | 'scopes'>,
    scope: McpScope,
    description: string,
  ): Promise<string | null> {
    if (await this.redis.sismember(declinedKey(auth.grantId), scope)) return null;
    const grant = await this.grants.findOne({
      where: { id: auth.grantId },
      select: { id: true, clientId: true },
    });
    if (grant) {
      const key = stepUpKey(auth.userId, grant.clientId);
      await this.redis.multi().sadd(key, scope).expire(key, STEP_UP_TTL_S).exec();
    }
    const scopes = MCP_SCOPE_IDS.filter((id) => id === scope || auth.scopes.includes(id));
    return bearerChallenge(mcpUrls(this.config), 'insufficient_scope', scopes, description);
  }

  /**
   * The MCP endpoint's check: a live access token on a live grant, for an account that isn't suspended and still has
   * the `mcp` feature. Null for anything else (the caller answers 401).
   */
  async verifyAccessToken(raw: unknown): Promise<McpAuth | null> {
    if (!looksLike(raw, 'access')) return null;
    const token = await this.tokens.findOne({
      where: { tokenHash: hashToken(raw), kind: 'access' },
      relations: { grant: { client: true } },
    });
    if (!token || token.revokedAt || token.expiresAt.getTime() <= Date.now()) return null;
    const grant = token.grant;
    if (grant.revokedAt) return null;
    const user = await this.users.findOne({
      where: { id: grant.userId },
      select: { id: true, suspendedAt: true, product: true, features: true },
    });
    if (!user || user.suspendedAt || user.product !== 'pages') return null;
    const features = await this.features.list(user.id);
    if (!features.includes('mcp')) return null;
    const projectIds = grant.allProjects
      ? null
      : (
          await this.dataSource
            .getRepository(McpGrantProjectEntity)
            .find({ where: { grantId: grant.id }, select: { projectId: true } })
        ).map((row) => row.projectId);
    // Last use is kept to the minute, so a busy client doesn't write on every call.
    if (!grant.lastUsedAt || Date.now() - grant.lastUsedAt.getTime() > 60_000) {
      await this.grants.update(grant.id, { lastUsedAt: new Date() }).catch(() => undefined);
    }
    return {
      userId: grant.userId,
      grantId: grant.id,
      clientName: grant.client.name,
      scopes: grant.scopes,
      projectIds,
      stepUp: stepUpStyle(grant.client),
      features,
    };
  }

  private async exchangeCode(
    client: McpClientEntity,
    body: Record<string, unknown>,
  ): Promise<TokenResponse> {
    if (!looksLike(body.code, 'code')) {
      throw new OAuthError('invalid_grant', 'The code is missing or malformed.');
    }
    const stored = await this.redis.getdel(`mcp:code:${hashToken(body.code).toString('hex')}`);
    if (!stored) {
      throw new OAuthError('invalid_grant', 'The code is unknown, used or expired.');
    }
    const code = JSON.parse(stored) as PendingCode;
    if (
      code.clientRowId !== client.id ||
      body.redirect_uri !== code.redirectUri ||
      !verifyPkce(body.code_verifier, code.codeChallenge)
    ) {
      // A code presented wrongly is burnt (GETDEL above), and so is the grant it would have opened.
      await this.revokeGrantById(code.grantId);
      throw new OAuthError(
        'invalid_grant',
        'The code, client, redirect URI or PKCE verifier do not match.',
      );
    }
    const grant = await this.grants.findOne({ where: { id: code.grantId } });
    if (!grant || grant.revokedAt) {
      throw new OAuthError('invalid_grant', 'This connection was revoked.');
    }
    await this.limitPerGrant(grant.id);
    const issued = await this.issue(grant, uuidv7());
    // MF3: the connect card waiting in the builder moves on once the app holds its first token.
    await this.announce(grant.userId, grant.id);
    return issued;
  }

  private async refresh(
    client: McpClientEntity,
    body: Record<string, unknown>,
  ): Promise<TokenResponse> {
    if (!looksLike(body.refresh_token, 'refresh')) {
      throw new OAuthError('invalid_grant', 'The refresh token is missing or malformed.');
    }
    const token = await this.tokens.findOne({
      where: { tokenHash: hashToken(body.refresh_token), kind: 'refresh' },
      relations: { grant: true },
    });
    if (!token || token.grant.clientId !== client.id) {
      throw new OAuthError('invalid_grant', 'Unknown refresh token.');
    }
    if (token.usedAt || token.revokedAt) {
      // Reuse of a rotated token: someone else may hold it. End the whole connection.
      this.logger.warn(`mcp.refresh.reuse grantId=${token.grantId}`);
      await this.revokeGrantById(token.grantId);
      throw new OAuthError('invalid_grant', 'This refresh token was already used.');
    }
    if (token.expiresAt.getTime() <= Date.now() || token.grant.revokedAt) {
      throw new OAuthError(
        'invalid_grant',
        'The refresh token expired or the connection was revoked.',
      );
    }
    if (typeof body.scope === 'string' && body.scope.trim()) {
      const asked = parseMcpScopes(body.scope);
      if (asked.length === 0 || asked.some((scope) => !token.grant.scopes.includes(scope))) {
        throw new OAuthError(
          'invalid_scope',
          'A refresh can only keep or narrow the permissions given.',
        );
      }
    }
    // MC12.4: limited per connection, before the token is marked used, so a limited refresh can be retried.
    await this.limitPerGrant(token.grantId);
    // Rotation: marked used only if nobody beat us to it (two refreshes at once: one wins, one is reuse).
    const marked = await this.tokens.update(
      { id: token.id, usedAt: IsNull() },
      { usedAt: new Date() },
    );
    if ((marked.affected ?? 0) === 0) {
      await this.revokeGrantById(token.grantId);
      throw new OAuthError('invalid_grant', 'This refresh token was already used.');
    }
    return this.issue(token.grant, token.familyId);
  }

  private async issue(grant: McpGrantEntity, familyId: string): Promise<TokenResponse> {
    const access = newToken('access');
    const refresh = newToken('refresh');
    const now = Date.now();
    await this.tokens.insert([
      {
        id: uuidv7(),
        grantId: grant.id,
        kind: 'access',
        tokenHash: hashToken(access),
        familyId,
        expiresAt: new Date(now + TOKEN_TTL_MS.access),
      },
      {
        id: uuidv7(),
        grantId: grant.id,
        kind: 'refresh',
        tokenHash: hashToken(refresh),
        familyId,
        expiresAt: new Date(now + TOKEN_TTL_MS.refresh),
      },
    ]);
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_MS.access / 1000,
      refresh_token: refresh,
      scope: grant.scopes.join(' '),
    };
  }

  /**
   * MCP-SERVER-PLAN MC12.4: token requests are limited per connection. Claude and ChatGPT each use one client id for
   * all their users, so a limit per client id would throttle every one of them together.
   */
  private async limitPerGrant(grantId: string): Promise<void> {
    const wait = await this.limiter.hit(`token:grant:${grantId}`, TOKENS_PER_GRANT_MINUTE, 60);
    if (wait > 0) {
      throw new OAuthError('slow_down', `Too many token requests. Wait ${wait} seconds.`, 429);
    }
  }

  private async revokeGrantById(grantId: string): Promise<void> {
    const now = new Date();
    await this.grants.update({ id: grantId, revokedAt: IsNull() }, { revokedAt: now });
    await this.tokens.update({ grantId, revokedAt: IsNull() }, { revokedAt: now });
    const grant = await this.grants.findOne({
      where: { id: grantId },
      select: { id: true, userId: true },
    });
    if (grant) await this.announce(grant.userId, grantId);
  }

  /** MF5: Connected apps and the connect card, in every open tab, update now. Never fails the caller. */
  private async announce(userId: string, grantId: string): Promise<void> {
    try {
      await this.events.publish(userId, { type: 'mcp.connection.updated', grantId });
    } catch (error) {
      this.logger.warn(
        `mcp.connection.event_failed grantId=${grantId} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async pending(
    requestId: string,
    userId: string,
  ): Promise<{ pending: PendingRequest; client: McpClientEntity }> {
    const key = `mcp:authz:${requestId}`;
    const raw =
      typeof requestId === 'string' && requestId.length < 100 ? await this.redis.get(key) : null;
    if (!raw) throw new NotFoundException();
    const pending = JSON.parse(raw) as PendingRequest;
    if (pending.userId && pending.userId !== userId) throw new NotFoundException();
    if (!pending.userId) {
      pending.userId = userId;
      // MC12.5: a permission a tool asked for is offered even when the app asks again for only its usual set (ChatGPT
      // does), unticked if it's opt-in (MF6.6). Without it the owner could never give it, and the app asked forever.
      const stepUp = await this.redis.smembers(stepUpKey(userId, pending.clientRowId));
      pending.scopes = MCP_SCOPE_IDS.filter(
        (id) => pending.scopes.includes(id) || stepUp.includes(id),
      );
      await this.redis.set(key, JSON.stringify(pending), 'KEEPTTL');
    }
    const client = await this.dataSource
      .getRepository(McpClientEntity)
      .findOne({ where: { id: pending.clientRowId } });
    if (!client) throw new NotFoundException();
    return { pending, client };
  }

  private isOurResource(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    const ours = mcpUrls(this.config).resource;
    // Case-insensitive scheme and host, and a trailing slash tolerated (the spec's robustness advice).
    try {
      const asked = new URL(value);
      const expected = new URL(ours);
      return (
        asked.origin.toLowerCase() === expected.origin.toLowerCase() &&
        asked.pathname.replace(/\/$/, '') === expected.pathname &&
        !asked.search &&
        !asked.hash
      );
    } catch {
      return false;
    }
  }

  private redirectHost(uri: string): string {
    try {
      const url = new URL(uri);
      return url.host || `${url.protocol}//`;
    } catch {
      return uri;
    }
  }

  /** The client's redirect URI with our answer (and `iss`, RFC 9207) added to its query. */
  private redirectWith(uri: string, params: Record<string, string | null>): string {
    const url = new URL(uri);
    for (const [key, value] of Object.entries(params)) {
      if (value !== null) url.searchParams.set(key, value);
    }
    url.searchParams.set('iss', mcpUrls(this.config).issuer);
    return url.toString();
  }
}
