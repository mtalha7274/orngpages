import { Injectable, Logger } from '@nestjs/common';
import { App, Octokit } from 'octokit';
import { AppConfigService } from '../../config/app-config.service';
import { type MasterKeys, parseMasterKeys } from '../../secrets/site-secrets.crypto';
import type { GitHubRequest } from './push';

export interface GitHubAppSettings {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string;
}

/** A user-to-server token and when it and its refresh token run out. */
export interface GitHubUserTokens {
  accessToken: string;
  accessExpiresAt: string | null;
  refreshToken: string | null;
  refreshExpiresAt: string | null;
}

/** CE5.11: Octokit's own log lines go through ours, as text only (never request options or headers). */
function octokitLog(logger: Logger) {
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string) => logger.warn(`github.octokit ${message.slice(0, 200)}`),
    error: (message: string) => logger.error(`github.octokit ${message.slice(0, 200)}`),
  };
}

/** GITHUB-CONNECT-PLAN GC7.5: warn when a token has under this share of its hourly requests left. */
const RATE_LIMIT_WARN_SHARE = 0.1;
const RATE_LIMIT_LOG_EVERY_MS = 60_000;
const lastRateLimitLog = new Map<string, number>();

/** GC7.5: one log line a minute per kind of token while GitHub's remaining requests are low. */
export function noteRateLimit(
  logger: Logger,
  kind: string,
  headers: Record<string, unknown> | undefined,
): void {
  const remaining = Number(headers?.['x-ratelimit-remaining']);
  const limit = Number(headers?.['x-ratelimit-limit']);
  if (!Number.isFinite(remaining) || !Number.isFinite(limit) || limit <= 0) return;
  if (remaining >= limit * RATE_LIMIT_WARN_SHARE) return;
  const now = Date.now();
  if (now - (lastRateLimitLog.get(kind) ?? 0) < RATE_LIMIT_LOG_EVERY_MS) return;
  lastRateLimitLog.set(kind, now);
  const resource =
    typeof headers?.['x-ratelimit-resource'] === 'string' ? headers['x-ratelimit-resource'] : '';
  logger.warn(
    `github.rate_limit_low kind=${kind} remaining=${remaining} limit=${limit} ${resource}`.trim(),
  );
}

function watchRateLimit(octokit: Octokit, logger: Logger, kind: string): void {
  octokit.hook.after('request', (response) => {
    noteRateLimit(logger, kind, response.headers);
  });
  octokit.hook.error('request', (error) => {
    noteRateLimit(
      logger,
      kind,
      (error as { response?: { headers?: Record<string, unknown> } }).response?.headers,
    );
    throw error;
  });
}

/** GC4.4: the installation's settings page on GitHub (repo access, new permissions). */
export function installationSettingsUrl(installation: {
  id: number;
  accountLogin: string;
  accountType: 'User' | 'Organization';
}): string {
  return installation.accountType === 'Organization'
    ? `https://github.com/organizations/${encodeURIComponent(installation.accountLogin)}/settings/installations/${installation.id}`
    : `https://github.com/settings/installations/${installation.id}`;
}

/**
 * CODE-EXPORT-PLAN CE5: the one place that talks to GitHub as our app (`octokit`'s `App`: app JWT, installation tokens,
 * the OAuth user flow). Off (`available: false`) unless all six app values and the site secrets' master keys are set.
 * Octokit retries and honours rate limits (`retry-after`) through its bundled retry and throttling plugins.
 */
@Injectable()
export class GitHubAppService {
  private readonly logger = new Logger('github');
  readonly master: MasterKeys | null;
  private appInstance: { settings: GitHubAppSettings; app: App } | null = null;

  constructor(private readonly config: AppConfigService) {
    const { SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT } = config.get('secrets');
    this.master = parseMasterKeys(SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT);
  }

  /** Read on each use, so keys saved on a self-hosted install's Keys page work at once (OPEN-SOURCE-PLAN OS2.2). */
  get settings(): GitHubAppSettings | null {
    const env = this.config.get('github');
    return env.GITHUB_SYNC_ENABLED &&
      env.GITHUB_APP_ID &&
      env.GITHUB_APP_SLUG &&
      env.GITHUB_APP_CLIENT_ID &&
      env.GITHUB_APP_CLIENT_SECRET &&
      env.GITHUB_APP_PRIVATE_KEY &&
      env.GITHUB_APP_WEBHOOK_SECRET
      ? {
          appId: env.GITHUB_APP_ID,
          slug: env.GITHUB_APP_SLUG,
          clientId: env.GITHUB_APP_CLIENT_ID,
          clientSecret: env.GITHUB_APP_CLIENT_SECRET,
          privateKey: env.GITHUB_APP_PRIVATE_KEY,
          webhookSecret: env.GITHUB_APP_WEBHOOK_SECRET,
        }
      : null;
  }

  /** Whether GitHub sync is configured on this server. */
  get available(): boolean {
    return this.settings !== null && this.master !== null;
  }

  private app(): App {
    const settings = this.settings;
    if (!settings) throw new Error('GitHub app is not configured');
    const made = this.appInstance;
    if (
      made &&
      (Object.keys(settings) as (keyof GitHubAppSettings)[]).every(
        (key) => made.settings[key] === settings[key],
      )
    ) {
      return made.app;
    }
    const app = new App({
      appId: settings.appId,
      privateKey: settings.privateKey,
      oauth: { clientId: settings.clientId, clientSecret: settings.clientSecret },
      webhooks: { secret: settings.webhookSecret },
      log: octokitLog(this.logger),
    });
    this.appInstance = { settings, app };
    return app;
  }

  /** CE5.2: install the app on an account, then authorise (the app asks for authorisation during installation). */
  installUrl(state: string): string {
    return `https://github.com/apps/${this.settings!.slug}/installations/new?state=${encodeURIComponent(state)}`;
  }

  /** CE5.2: the authorisation step alone ("Finish connecting" after an install started on GitHub). */
  authorizeUrl(state: string): string {
    const query = new URLSearchParams({ client_id: this.settings!.clientId, state });
    return `https://github.com/login/oauth/authorize?${query.toString()}`;
  }

  async exchangeCode(code: string): Promise<GitHubUserTokens> {
    const { authentication } = await this.app().oauth.createToken({ code });
    return toTokens(authentication);
  }

  async refresh(refreshToken: string): Promise<GitHubUserTokens> {
    const { authentication } = await this.app().oauth.refreshToken({ refreshToken });
    return toTokens(authentication);
  }

  /** CE5.10: account deletion revokes the user's grant (`DELETE /applications/{client_id}/grant`). */
  async revokeGrant(accessToken: string): Promise<void> {
    await this.app().oauth.deleteAuthorization({ token: accessToken });
  }

  /** Acting as the user: their own view of installations and repos, and repo creation (CE5.3). */
  userRequest(accessToken: string): { request: GitHubRequest; octokit: Octokit } {
    const octokit = new Octokit({ auth: accessToken, log: octokitLog(this.logger) });
    watchRateLimit(octokit, this.logger, 'user');
    const request: GitHubRequest = octokit.request;
    return { request, octokit };
  }

  /**
   * CE5.11: an installation token minted for one push (about an hour, never stored), scoped to the one repo and to
   * `contents: write` (plus the metadata read every token has). A bug can touch only the linked repo.
   */
  async repoRequest(installationId: number, repoId: number): Promise<GitHubRequest> {
    const response = await this.app().octokit.request(
      'POST /app/installations/{installation_id}/access_tokens',
      {
        installation_id: installationId,
        repository_ids: [repoId],
        permissions: { contents: 'write', metadata: 'read' },
      },
    );
    const octokit = new Octokit({ auth: response.data.token, log: octokitLog(this.logger) });
    watchRateLimit(octokit, this.logger, 'installation');
    const request: GitHubRequest = octokit.request;
    return request;
  }
}

function toTokens(authentication: {
  token: string;
  expiresAt?: string;
  refreshToken?: string;
  refreshTokenExpiresAt?: string;
}): GitHubUserTokens {
  return {
    accessToken: authentication.token,
    accessExpiresAt: authentication.expiresAt ?? null,
    refreshToken: authentication.refreshToken ?? null,
    refreshExpiresAt: authentication.refreshTokenExpiresAt ?? null,
  };
}
