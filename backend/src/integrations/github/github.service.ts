import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  GITHUB_ERROR,
  type GitHubCallbackDto,
  type GitHubCallbackRequest,
  type GitHubConnectDto,
  type GitHubConnectRequest,
  type GitHubErrorDetails,
  type GitHubHoldDto,
  type GitHubLinkRequest,
  type GitHubProjectDto,
  type GitHubPushAnywayRequest,
  type GitHubRepoDto,
  type GitHubResolveRequest,
  type GitHubReturnTo,
  PLAN_REQUIRED,
  PRODUCT_NAME,
} from '@repo/shared';
import { planAllows } from '@repo/shared/plans';
import { In, type Repository } from 'typeorm';
import { EntitlementService } from '../../plans/entitlement.service';
import { PaymentRequiredException } from '../../common/exceptions/payment-required.exception';
import {
  CodeVersionEntity,
  GitHubInstallationEntity,
  type GitHubLinkDecision,
  type GitHubLinkHold,
  ProjectEntity,
  ProjectGitHubLinkEntity,
} from '../../database/entities';
import { VERSION_TRAILER } from './commit-message';
import {
  describeError,
  errorStatus,
  isTransient,
  responseHeader,
  responseMessage,
  responseReason,
} from './errors';
import { GitHubAppService, installationSettingsUrl } from './github-app.service';
import { GitHubQueue } from './github-queue';
import { GitHubStateStore, GitHubTokensService } from './github-tokens.service';
import { GitHubUserCache, type RepositorySelection } from './github-user-cache';
import { isHeld } from './held-codes';
import { GitHubLinkStates } from './link-states';
import type { GitHubRequest } from './push';
import { upsertInstallation } from './upsert-installation';

/** Repos listed per installation (the picker shows the newest first). */
const MAX_REPOS = 300;
/** CE5.3: `name`, `name-2` … `name-10` on a clash. */
const MAX_NAME_TRIES = 10;
/** GC3.3: a repo we made this recently, still empty, is reused on a retry instead of making `-2`. */
const REUSE_WITHIN_MS = 60 * 60_000;
/** GC4.2: root files named when a repo isn't empty. */
const MAX_FILES_NAMED = 5;
/** GC4.1: lists up to this long get a real emptiness check per repo. */
const VERIFY_EMPTY_UP_TO = 30;
/** GC1.1: the card's check with GitHub never holds the card up for long. */
const CARD_CHECK_TIMEOUT_MS = 5_000;
/** GC11.9: how far back a repo's own history is searched for this site's last push. */
const RELINK_COMMITS = 100;
const REPO_DESCRIPTION = `Made with ${PRODUCT_NAME}`;
const NO_SELECTIONS: Record<string, RepositorySelection> = {};

interface GitHubInstallationJson {
  id: number;
  account: { id?: number; login: string; type: string } | null;
  repository_selection?: RepositorySelection;
  suspended_at?: string | null;
}

interface HeadCommit {
  sha: string;
  /** The latest commits' messages, newest first. */
  messages: string[];
  treeSha: string;
}

interface GitHubRepoJson {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  size: number;
  archived?: boolean;
  description?: string | null;
  created_at?: string;
  owner: { login: string };
  permissions?: { push?: boolean; admin?: boolean };
}

/** What a new link starts from in a repo that has commits. */
interface ExistingRepoStart {
  /** GC11.9: this site's version its last push there was made from. */
  pushedVersionId: string | null;
  /** GC0.3: the commit the owner chose to replace, and its files. */
  replacedCommit: string | null;
  replacedPaths: string[];
}
const NOTHING_THERE: ExistingRepoStart = {
  pushedVersionId: null,
  replacedCommit: null,
  replacedPaths: [],
};

/** An installation as GitHub listed it just now (GC1.4). */
interface FreshInstallation {
  id: number;
  accountLogin: string;
  accountType: 'User' | 'Organization';
  accountId: number | null;
  selection: RepositorySelection;
  settingsUrl: string;
}

interface UserAccess {
  token: string;
  login: string;
  id: number;
}

function accountType(type: string | undefined): 'User' | 'Organization' {
  return type === 'Organization' ? 'Organization' : 'User';
}

/** GC3.1: one GitHub failure, as the error `code` the card turns into its fix. */
function githubError(
  status: 403 | 409 | 422 | 503,
  code: string,
  message: string,
  details?: GitHubErrorDetails,
): HttpException {
  const body = { code, message, ...(details ? { details } : {}) };
  switch (status) {
    case 403:
      return new ForbiddenException(body);
    case 422:
      return new UnprocessableEntityException(body);
    case 503:
      return new ServiceUnavailableException(body);
    default:
      return new ConflictException(body);
  }
}

const notConnected = () =>
  githubError(409, GITHUB_ERROR.NOT_CONNECTED, 'Connect your GitHub account again.');
const unavailable = () =>
  githubError(503, GITHUB_ERROR.UNAVAILABLE, "GitHub isn't answering. Try again in a minute.");
const notYours = (message = "That GitHub installation isn't one your account can use.") =>
  new ForbiddenException({ code: 'GITHUB_INSTALLATION_NOT_YOURS', message });

/**
 * CODE-EXPORT-PLAN CE5.2, CE5.3, CE5.9 and GITHUB-CONNECT-PLAN GC1 to GC6: connecting GitHub, picking or creating a
 * repo, and the card's state. Every repo decision uses the user's own view of GitHub (their token), never the bot's,
 * so nobody can use our app to write to a repo they can't write to themselves (review finding 1). GitHub is the
 * source of truth for installations: the stored rows follow what it lists (GC1.1).
 */
@Injectable()
export class GitHubService {
  private readonly logger = new Logger('github');

  constructor(
    private readonly app: GitHubAppService,
    private readonly tokens: GitHubTokensService,
    private readonly states: GitHubStateStore,
    private readonly queue: GitHubQueue,
    private readonly entitlements: EntitlementService,
    private readonly linkStates: GitHubLinkStates,
    private readonly userCache: GitHubUserCache,
    @InjectRepository(GitHubInstallationEntity)
    private readonly installations: Repository<GitHubInstallationEntity>,
    @InjectRepository(ProjectGitHubLinkEntity)
    private readonly links: Repository<ProjectGitHubLinkEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(CodeVersionEntity)
    private readonly versions: Repository<CodeVersionEntity>,
  ) {}

  private requireAvailable(): void {
    if (!this.app.available) {
      throw new ServiceUnavailableException({
        code: 'GITHUB_UNAVAILABLE',
        message: "GitHub isn't set up on this server.",
      });
    }
  }

  private async allowed(userId: string): Promise<boolean> {
    return planAllows(await this.entitlements.currentPlan(userId), 'githubSync');
  }

  /** CE0.4, CE7.1: GitHub comes with a plan (Starter and up). */
  private async requirePlan(userId: string): Promise<void> {
    if (!(await this.allowed(userId))) {
      throw new PaymentRequiredException({
        code: PLAN_REQUIRED,
        message: 'GitHub sync comes with Starter.',
      });
    }
  }

  /** A link made by someone else (the project moved accounts, CE5.10) is removed on sight. */
  private async currentLink(project: ProjectEntity): Promise<ProjectGitHubLinkEntity | null> {
    const link = await this.links.findOne({ where: { projectId: project.id } });
    if (link && link.userId !== project.userId) {
      await this.links.delete({ id: link.id });
      return null;
    }
    return link;
  }

  /** `GET /projects/:projectId/github`. Checks the installations with GitHub first (GC1.1). */
  async state(userId: string, project: ProjectEntity): Promise<GitHubProjectDto> {
    const available = this.app.available;
    if (available) await this.reconcileIfDue(userId);
    const [allowed, token, rows, link, selections, pendingApprovals] = await Promise.all([
      this.allowed(userId),
      available ? this.tokens.find(userId) : null,
      available ? this.installations.find({ where: { userId }, order: { createdAt: 'ASC' } }) : [],
      // Off: nothing is read (the tables may not exist yet).
      available ? this.currentLink(project) : null,
      available ? this.userCache.selections(userId) : NO_SELECTIONS,
      available ? this.userCache.pending(userId) : [],
    ]);
    const pending =
      link && available
        ? (await this.queue.pending(project.id)) || (allowed && (await this.foundCommits(link)))
        : false;
    const connected = Boolean(token);
    return {
      available,
      allowed,
      connected,
      githubLogin: token?.githubLogin ?? null,
      // Not connected: the card offers Connect, whatever was stored before (GC1.3).
      installations: connected
        ? rows
            .filter((installation) => !installation.suspendedAt)
            .map((installation) => ({
              id: installation.installationId,
              accountLogin: installation.accountLogin,
              accountType: installation.accountType,
              repositorySelection: selections[String(installation.installationId)] ?? 'all',
              settingsUrl: installationSettingsUrl({
                id: installation.installationId,
                accountLogin: installation.accountLogin,
                accountType: installation.accountType,
              }),
            }))
        : [],
      pendingApprovals,
      link: link
        ? {
            repoFullName: link.repoFullName,
            repoUrl: `https://github.com/${link.repoFullName}`,
            branch: link.defaultBranch,
            private: link.private,
            status: link.status,
            lastError: link.lastError,
            errorCode: link.errorCode,
            lastCommitSha: link.lastCommitSha,
            lastCommitUrl: link.lastCommitSha
              ? `https://github.com/${link.repoFullName}/commit/${link.lastCommitSha}`
              : null,
            lastPushedAt: link.lastPushedAt?.toISOString() ?? null,
            pending,
            settingsUrl: linkedSettingsUrl(link, rows),
            hold: link.hold && holdDto(link.hold),
            lastPull: link.lastPull,
          }
        : null,
    };
  }

  /**
   * GC11.1: opening the card looks for commits we haven't seen, at most once a minute per project, so the pull works
   * without GitHub's push event. Only the branch's head is read; the sync itself runs on the queue. A failure is no
   * news: the next sync says what's wrong. True when a sync was queued.
   */
  private async foundCommits(link: ProjectGitHubLinkEntity): Promise<boolean> {
    if (link.status !== 'active' && !isHeld(link)) return false;
    if (!(await this.userCache.claimBranchCheck(link.projectId))) return false;
    const [owner, repo] = link.repoFullName.split('/');
    const look = async () => {
      const request = await this.app.repoRequest(link.installationId, link.repoId);
      const { data } = await request('GET /repos/{owner}/{repo}/git/ref/{ref}', {
        owner,
        repo,
        ref: `heads/${link.defaultBranch}`,
        request: { retries: 0 },
      });
      return (data as { object: { sha: string } }).object.sha;
    };
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), CARD_CHECK_TIMEOUT_MS);
      });
      const sha = await Promise.race([look(), late]);
      // A commit the owner is already asked about isn't news either.
      const asked = link.hold && link.hold.kind !== 'public_secret' ? link.hold.headSha : null;
      if (!sha || [link.syncedCommitSha, link.pendingPush?.sha, asked].includes(sha)) return false;
      await this.queue.push(link.projectId, { now: true });
      return true;
    } catch (error) {
      this.logger.debug(
        `github.branch_check_failed projectId=${link.projectId} ${describeError(error)}`,
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * GC1.1: at most once a minute per user, the card asks GitHub which installations the user can reach. A failure
   * keeps the stored rows (GitHub down never blocks the card); a 401 drops the token (GC1.3).
   */
  private async reconcileIfDue(userId: string): Promise<void> {
    if (!(await this.tokens.find(userId))) return;
    if (!(await this.userCache.claimReconcile(userId))) return;
    try {
      const access = await this.tokens.accessToken(userId);
      if (!access) return;
      await this.reconcile(userId, access.token, access.githubUserId, true);
    } catch (error) {
      if (errorStatus(error) === 401) {
        await this.dropToken(userId);
        return;
      }
      this.logger.warn(`github.reconcile_failed userId=${userId} ${describeError(error)}`);
    }
  }

  /**
   * GC1.1, GC1.2: stores what GitHub lists for this user's token and removes rows it no longer lists. Links follow:
   * a removed installation pauses its links (`app_removed`), a suspended one `suspended`, and one listed again
   * resumes them (GC0.2). Throws GitHub's own error when the list can't be read.
   */
  private async reconcile(
    userId: string,
    token: string,
    githubUserId: number,
    quick = false,
  ): Promise<GitHubInstallationJson[]> {
    const { octokit } = this.app.userRequest(token);
    const listed = (
      (await octokit.paginate('GET /user/installations', {
        per_page: 100,
        // The card's check: no retries, a short wait (a failure keeps the stored rows).
        ...(quick
          ? { request: { retries: 0, signal: AbortSignal.timeout(CARD_CHECK_TIMEOUT_MS) } }
          : {}),
      })) as unknown as GitHubInstallationJson[]
    ).filter((installation) => installation.account);

    const stored = await this.installations.find({ where: { userId } });
    const before = new Map(stored.map((row) => [row.installationId, row]));
    const listedIds = new Set(listed.map((installation) => installation.id));
    const added: GitHubInstallationJson[] = [];
    const suspended: number[] = [];
    const unsuspended: number[] = [];
    for (const installation of listed) {
      const account = installation.account!;
      const suspendedAt = installation.suspended_at ? new Date(installation.suspended_at) : null;
      const row = before.get(installation.id);
      // eslint-disable-next-line no-await-in-loop -- a handful of accounts
      await upsertInstallation(this.installations, {
        userId,
        installationId: installation.id,
        accountLogin: account.login,
        accountType: accountType(account.type),
        suspendedAt,
      });
      if (!row) added.push(installation);
      if (suspendedAt && !row?.suspendedAt) suspended.push(installation.id);
      if (!suspendedAt && row?.suspendedAt) unsuspended.push(installation.id);
    }
    const removed = stored
      .filter((row) => !listedIds.has(row.installationId))
      .map((row) => row.installationId);
    if (removed.length) {
      await this.installations.delete({ userId, installationId: In(removed) });
    }

    let paused = 0;
    for (const id of removed) {
      // eslint-disable-next-line no-await-in-loop -- a handful of installations
      paused += await this.linkStates.installationRemoved(id, userId);
    }
    for (const id of suspended) {
      // eslint-disable-next-line no-await-in-loop -- as above
      paused += await this.linkStates.installationSuspended(id, userId);
    }
    let resumed = 0;
    for (const id of unsuspended) {
      // eslint-disable-next-line no-await-in-loop -- as above
      resumed += await this.linkStates.installationUnsuspended(id, userId);
    }
    resumed += await this.linkStates.installationsListed(
      userId,
      listed
        .filter((installation) => !installation.suspended_at)
        .map((installation) => ({
          id: installation.id,
          accountLogin: installation.account!.login,
        })),
    );

    await this.userCache.saveSelections(
      userId,
      Object.fromEntries(
        listed.map((installation) => [installation.id, installation.repository_selection ?? 'all']),
      ),
    );
    // GC2.2: an organisation install that showed up ends the wait for it.
    const orgs = listed
      .filter((installation) => accountType(installation.account!.type) === 'Organization')
      .map((installation) => installation.account!.login);
    const newOrg = added.some(
      (installation) => accountType(installation.account!.type) === 'Organization',
    );
    if (orgs.length) await this.userCache.clearPending(userId, orgs, newOrg);
    await this.refreshLogin(userId, githubUserId, listed);

    if (added.length || removed.length || suspended.length || unsuspended.length) {
      this.logger.log(
        `github.reconcile userId=${userId} added=${added.length} removed=${removed.length} ` +
          `suspended=${suspended.length} unsuspended=${unsuspended.length} ` +
          `links_paused=${paused} links_resumed=${resumed}`,
      );
    }
    return listed;
  }

  /** GC5: a renamed GitHub account shows its new login, and the hourly access check asks by the new name. */
  private async refreshLogin(
    userId: string,
    githubUserId: number,
    listed: GitHubInstallationJson[],
  ): Promise<void> {
    const own = listed.find((installation) => installation.account?.id === githubUserId);
    if (!own?.account) return;
    const token = await this.tokens.find(userId);
    if (!token || token.githubLogin === own.account.login) return;
    await this.tokens.rename(userId, own.account.login);
    await this.links.update({ userId, githubUserId }, { githubLogin: own.account.login });
    this.logger.log(`github.login_renamed userId=${userId}`);
  }

  /** GC1.3: the user's authorisation answers 401 (revoked or expired): forget it, so the card shows Connect. */
  private async dropToken(userId: string): Promise<void> {
    await this.tokens.remove(userId);
    this.logger.log(`github.token_dropped userId=${userId}`);
  }

  /** GC3.1: a failed call with the user's token, as the error the card shows. */
  private async userFailure(userId: string, error: unknown, fallback: string): Promise<Error> {
    if (error instanceof HttpException) return error;
    if (errorStatus(error) === 401) {
      await this.dropToken(userId);
      return notConnected();
    }
    const sso = ssoRequired(error);
    if (sso) return sso;
    this.logger.warn(`github.request_failed userId=${userId} ${describeError(error)}`);
    if (isTransient(error)) return unavailable();
    return githubError(503, GITHUB_ERROR.UNAVAILABLE, fallback);
  }

  /** `POST /integrations/github/connect`: where to send the browser, with a fresh one-time state. */
  async connect(userId: string, body: GitHubConnectRequest): Promise<GitHubConnectDto> {
    this.requireAvailable();
    const project = await this.projects.findOne({ where: { id: body.projectId, userId } });
    if (!project) throw new NotFoundException();
    await this.requirePlan(userId);
    const mode = body.mode ?? 'auto';
    this.logger.log(`github.connect_start userId=${userId} mode=${mode}`);
    // Already connected (the app may be installed already): read the installations instead of sending the user to
    // GitHub's install page, which only offers "Configure" for an installed app and never comes back.
    if (mode === 'auto') {
      const access = await this.tokens.accessToken(userId);
      if (access) {
        let found: GitHubInstallationJson[] = [];
        try {
          found = await this.reconcile(userId, access.token, access.githubUserId);
          await this.userCache.markReconciled(userId);
        } catch (error) {
          if (errorStatus(error) === 401) await this.dropToken(userId);
          else
            this.logger.warn(`github.connect_read_failed userId=${userId} ${describeError(error)}`);
        }
        if (found.some((installation) => !installation.suspended_at)) {
          this.logger.log(`github.connect_in_place userId=${userId} installations=${found.length}`);
          return { url: null };
        }
      }
    }
    const state = await this.states.create({
      userId,
      projectId: project.id,
      returnTo: body.returnTo ?? 'code',
    });
    return {
      url: mode === 'authorize' ? this.app.authorizeUrl(state) : this.app.installUrl(state),
    };
  }

  /**
   * `POST /integrations/github/callback` (CE5.2). Nothing is stored without a valid state that this user started.
   * The code becomes a user token; the installations stored are only those GitHub lists for that token, and a
   * returned `installation_id` that isn't among them is refused (or waits for an organisation owner, GC2.2).
   */
  async callback(userId: string, body: GitHubCallbackRequest): Promise<GitHubCallbackDto> {
    this.requireAvailable();
    const started = body.state ? await this.states.consume(body.state) : null;
    if (!started || started.userId !== userId) {
      this.logger.log(`github.connect_state_invalid userId=${userId}`);
      throw new BadRequestException({
        code: 'GITHUB_STATE_INVALID',
        message:
          'This GitHub connection expired or was started elsewhere. Start again from the Code view.',
      });
    }
    await this.requirePlan(userId);
    const returnTo: GitHubReturnTo = started.returnTo ?? 'code';
    const done = (result: GitHubCallbackDto['result']): GitHubCallbackDto => {
      this.logger.log(`github.connect_done userId=${userId} result=${result}`);
      return { result, projectId: started.projectId, returnTo };
    };
    if (!body.code) {
      if (body.setupAction === 'request') {
        await this.rememberRequest(userId, null, []);
        return done('pending_approval');
      }
      this.logger.log(`github.connect_code_missing userId=${userId}`);
      throw new BadRequestException({
        code: 'GITHUB_CODE_MISSING',
        message: 'GitHub did not finish the authorisation. Try connecting again.',
      });
    }

    let tokens;
    try {
      tokens = await this.app.exchangeCode(body.code);
    } catch (error) {
      this.logger.warn(`github.code_exchange_failed userId=${userId} ${describeError(error)}`);
      throw new BadRequestException({
        code: 'GITHUB_CODE_INVALID',
        message: 'GitHub did not accept this sign-in. Try connecting again.',
      });
    }
    let reachable: GitHubInstallationJson[];
    try {
      const { request } = this.app.userRequest(tokens.accessToken);
      const me = (await request('GET /user')).data as { id: number; login: string };
      await this.tokens.save(userId, me, tokens);
      this.logger.log(`github.connect_authorised userId=${userId}`);
      reachable = await this.reconcile(userId, tokens.accessToken, me.id);
      await this.userCache.markReconciled(userId);
    } catch (error) {
      throw await this.userFailure(
        userId,
        error,
        'Could not read your GitHub installations. Try again.',
      );
    }

    const listed = body.installationId
      ? reachable.some((item) => item.id === body.installationId)
      : false;
    if (body.setupAction === 'request' && !listed) {
      // CE5.2, GC2.2: an organisation owner must approve; the `installation.created` webhook or GC1.1 finishes it.
      await this.rememberRequest(userId, tokens.accessToken, reachable);
      return done('pending_approval');
    }
    if (body.installationId && !listed) {
      this.logger.log(`github.connect_installation_refused userId=${userId}`);
      throw notYours();
    }
    return done('connected');
  }

  /**
   * GC2.2: GitHub doesn't say which organisation an install request was for. When the user belongs to exactly one
   * organisation without the app, that's the one; otherwise the card says "your organisation" (login '').
   */
  private async rememberRequest(
    userId: string,
    token: string | null,
    reachable: GitHubInstallationJson[],
  ): Promise<void> {
    let login = '';
    if (token) {
      try {
        const { request } = this.app.userRequest(token);
        const orgs = (await request('GET /user/orgs', { per_page: 100 })).data as {
          login: string;
        }[];
        const installed = new Set(
          reachable.map((installation) => installation.account?.login.toLowerCase()),
        );
        const candidates = orgs.filter((org) => !installed.has(org.login.toLowerCase()));
        if (candidates.length === 1) login = candidates[0]!.login;
      } catch (error) {
        this.logger.warn(`github.request_org_unknown userId=${userId} ${describeError(error)}`);
      }
    }
    await this.userCache.addPending(userId, login);
    this.logger.log(`github.connect_pending userId=${userId} org_known=${login !== ''}`);
  }

  private async userAccess(userId: string): Promise<UserAccess> {
    const access = await this.tokens.accessToken(userId);
    if (!access) throw notConnected();
    return { token: access.token, login: access.login, id: access.githubUserId };
  }

  /**
   * GC1.4: the installation must still be listed by GitHub for this user right now (one call). Gone:
   * `GITHUB_INSTALLATION_GONE` with the account; never theirs: `GITHUB_INSTALLATION_NOT_YOURS`.
   */
  private async freshInstallation(
    userId: string,
    access: UserAccess,
    installationId: number,
  ): Promise<FreshInstallation> {
    const known = await this.installations.findOne({ where: { userId, installationId } });
    let listed: GitHubInstallationJson[];
    try {
      listed = await this.reconcile(userId, access.token, access.id);
      await this.userCache.markReconciled(userId);
    } catch (error) {
      throw await this.userFailure(
        userId,
        error,
        'Could not read your GitHub installations. Try again.',
      );
    }
    const found = listed.find((installation) => installation.id === installationId);
    if (!found?.account) {
      if (!known) throw notYours();
      throw githubError(
        409,
        GITHUB_ERROR.INSTALLATION_GONE,
        `The ${PRODUCT_NAME} app isn't installed on ${known.accountLogin} any more.`,
        { account: known.accountLogin },
      );
    }
    const fresh: FreshInstallation = {
      id: found.id,
      accountLogin: found.account.login,
      accountType: accountType(found.account.type),
      accountId: found.account.id ?? null,
      selection: found.repository_selection ?? 'all',
      settingsUrl: '',
    };
    fresh.settingsUrl = installationSettingsUrl(fresh);
    if (found.suspended_at) {
      throw githubError(
        409,
        GITHUB_ERROR.INSTALLATION_GONE,
        `The ${PRODUCT_NAME} app is suspended on ${fresh.accountLogin}. Unsuspend it on GitHub, then try again.`,
        { account: fresh.accountLogin, url: fresh.settingsUrl },
      );
    }
    return fresh;
  }

  /** The repos of one installation that this user can see (their token), newest first. `stop`: found enough. */
  private async userRepos(
    token: string,
    installationId: number,
    stop?: (repo: GitHubRepoJson) => boolean,
  ): Promise<GitHubRepoJson[]> {
    const { octokit } = this.app.userRequest(token);
    const repos: GitHubRepoJson[] = [];
    for await (const page of octokit.paginate.iterator(
      'GET /user/installations/{installation_id}/repositories',
      { installation_id: installationId, per_page: 100 },
    )) {
      const items = page.data as unknown as GitHubRepoJson[];
      repos.push(...items);
      if (repos.length >= MAX_REPOS || (stop && items.some(stop))) break;
    }
    return repos.slice(0, MAX_REPOS);
  }

  /** `userRepos`, with GitHub's answers as the card's errors (a 404: the installation is gone, GC1.4). */
  private async installationRepos(
    userId: string,
    access: UserAccess,
    installation: FreshInstallation,
    stop?: (repo: GitHubRepoJson) => boolean,
  ): Promise<GitHubRepoJson[]> {
    try {
      return await this.userRepos(access.token, installation.id, stop);
    } catch (error) {
      if (errorStatus(error) === 404) {
        throw githubError(
          409,
          GITHUB_ERROR.INSTALLATION_GONE,
          `The ${PRODUCT_NAME} app isn't installed on ${installation.accountLogin} any more.`,
          { account: installation.accountLogin },
        );
      }
      throw await this.userFailure(
        userId,
        error,
        'Could not read your repositories on GitHub. Try again.',
      );
    }
  }

  /** `GET /projects/:projectId/github/repos?installationId=` (CE5.3, GC4). */
  async repos(userId: string, installationId: number): Promise<GitHubRepoDto[]> {
    this.requireAvailable();
    const access = await this.userAccess(userId);
    const installation = await this.freshInstallation(userId, access, installationId);
    const repos = await this.installationRepos(userId, access, installation);
    // GC4.1: GitHub's size lags (a pushed repo can still say 0), so a short list is checked for real. A long one keeps
    // the hint; linking checks again either way.
    const { request } = this.app.userRequest(access.token);
    const checked =
      repos.length <= VERIFY_EMPTY_UP_TO
        ? await Promise.all(
            repos.map(async (repo) =>
              repo.size === 0
                ? (await this.headCommit(request, repo).catch(() => null)) === null
                : false,
            ),
          )
        : repos.map((repo) => repo.size === 0);
    return repos.map((repo, index) => ({
      id: repo.id,
      fullName: repo.full_name,
      private: repo.private,
      defaultBranch: repo.default_branch,
      empty: checked[index]!,
      canPush: repo.permissions?.push === true,
      archived: repo.archived === true,
    }));
  }

  /** `POST /projects/:projectId/github/link`: a new private repo, or an existing empty one the user can push to. */
  async link(
    userId: string,
    project: ProjectEntity,
    body: GitHubLinkRequest,
  ): Promise<GitHubProjectDto> {
    this.requireAvailable();
    await this.requirePlan(userId);
    const access = await this.userAccess(userId);
    const installation = await this.freshInstallation(userId, access, body.installationId);
    const { request } = this.app.userRequest(access.token);

    let repo: GitHubRepoJson;
    let from: ExistingRepoStart = NOTHING_THERE;
    if ('create' in body) {
      repo = await this.createRepo(userId, request, installation, access, body.create);
    } else {
      ({ repo, from } = await this.existingRepo(
        userId,
        project,
        request,
        installation,
        access,
        body.repoId,
        body.replace === true,
      ));
    }

    const existing = await this.links.findOne({ where: { projectId: project.id } });
    await this.links.save(
      this.links.create({
        ...(existing ? { id: existing.id } : {}),
        projectId: project.id,
        userId,
        githubUserId: access.id,
        githubLogin: access.login,
        installationId: installation.id,
        repoId: repo.id,
        repoFullName: repo.full_name,
        defaultBranch: repo.default_branch || 'main',
        private: repo.private,
        status: 'active',
        errorCode: null,
        lastError: null,
        notifiedErrorCode: null,
        lastPushedVersionId: from.pushedVersionId,
        lastCommitSha: null,
        lastPushedAt: null,
        lastPushedPaths: from.replacedPaths,
        // GC11.1: a replaced repo's work counts as seen; any other commit there is pulled in first.
        syncedCommitSha: from.replacedCommit,
        pendingPush: null,
        decision: null,
        importedImages: {},
        lastPull: null,
        // Just confirmed from the user's own view.
        accessCheckedAt: new Date(),
        // CE1.19: a yes was for the other repo.
        hold: null,
        confirmedSecrets: [],
      }),
    );
    this.logger.log(
      `github.linked projectId=${project.id} created=${'create' in body} repoId=${repo.id} replaced=${from.replacedPaths.length}`,
    );
    await this.queue.push(project.id, { now: true });
    return this.state(userId, project);
  }

  /**
   * CE5.3, GC0.3, GC4: an existing repo must be visible to the app, not archived and pushable. A repo with files is
   * linked as is when this site pushed to it before (GC11.9: commits made on top since are pulled in, like plain git),
   * replaced when the owner asked for it, and refused otherwise so they can choose.
   */
  private async existingRepo(
    userId: string,
    project: ProjectEntity,
    request: GitHubRequest,
    installation: FreshInstallation,
    access: UserAccess,
    repoId: number,
    replace: boolean,
  ): Promise<{ repo: GitHubRepoJson; from: ExistingRepoStart }> {
    const found = (
      await this.installationRepos(userId, access, installation, (repo) => repo.id === repoId)
    ).find((candidate) => candidate.id === repoId);
    if (!found) {
      throw githubError(
        409,
        GITHUB_ERROR.REPO_NOT_VISIBLE,
        "That repository isn't available to the app. Add it on GitHub, then try again.",
        { url: installation.settingsUrl },
      );
    }
    if (found.archived) {
      throw new ConflictException({
        code: 'GITHUB_REPO_ARCHIVED',
        message: 'That repository is archived on GitHub. Unarchive it, or pick another one.',
      });
    }
    if (found.permissions?.push !== true) {
      throw new ForbiddenException({
        code: 'GITHUB_NO_PUSH_ACCESS',
        message: "Your GitHub account can't push to that repository.",
      });
    }
    let head: HeadCommit | null;
    try {
      head = await this.headCommit(request, found, RELINK_COMMITS);
    } catch (error) {
      throw await this.userFailure(userId, error, 'Could not read that repository. Try again.');
    }
    if (!head) return { repo: found, from: NOTHING_THERE };
    const pushedVersionId = await this.lastPushOfThisSite(project.id, head.messages);
    if (pushedVersionId && !replace) {
      this.logger.log(`github.relinked_own projectId=${project.id} repoId=${found.id}`);
      return { repo: found, from: { ...NOTHING_THERE, pushedVersionId } };
    }
    if (replace) {
      try {
        const replacedPaths = await this.treePaths(request, found, head.treeSha);
        return {
          repo: found,
          from: { pushedVersionId: null, replacedCommit: head.sha, replacedPaths },
        };
      } catch (error) {
        throw await this.userFailure(userId, error, 'Could not read that repository. Try again.');
      }
    }
    // GC4.2: say what's there (a README or licence from "Initialize this repository" counts).
    const files = await this.rootFiles(request, found);
    throw githubError(
      409,
      GITHUB_ERROR.REPO_NOT_EMPTY,
      files.length
        ? `${found.name} already has files (${files.join(', ')}). Replace them with your site? Their history stays on GitHub.`
        : `${found.name} already has files. Replace them with your site? Their history stays on GitHub.`,
      { files },
    );
  }

  /** The default branch's latest commit (and the messages before it); null when the repo has none (409 "Git Repository is empty"). */
  private async headCommit(
    request: GitHubRequest,
    repo: GitHubRepoJson,
    depth = 1,
  ): Promise<HeadCommit | null> {
    try {
      const { data } = await request('GET /repos/{owner}/{repo}/commits', {
        owner: repo.owner.login,
        repo: repo.name,
        per_page: depth,
      });
      const commits = data as {
        sha: string;
        commit?: { message?: string; tree?: { sha?: string } };
      }[];
      const treeSha = commits[0]?.commit?.tree?.sha;
      if (!treeSha) return null;
      return {
        sha: commits[0]!.sha,
        messages: commits.map((item) => item.commit?.message ?? ''),
        treeSha,
      };
    } catch (error) {
      if (errorStatus(error) === 409) return null;
      throw error;
    }
  }

  /**
   * The saved version the newest commit with our trailer names (CE5.5), when it's this project's; null for none or
   * another project's. Anyone can type the trailer, so it only says where to start comparing, never what is ours.
   */
  private async lastPushOfThisSite(projectId: string, messages: string[]): Promise<string | null> {
    const trailer = new RegExp(`^${VERSION_TRAILER}:\\s*([0-9a-f-]{36})\\s*$`, 'mi');
    const id = messages.map((message) => trailer.exec(message)?.[1]).find(Boolean);
    if (!id) return null;
    return (await this.versions.exists({ where: { id, projectId } })) ? id : null;
  }

  /** Every file in a tree outside `.github/` (never written or removed by us), for a replace (GC0.3). */
  private async treePaths(
    request: GitHubRequest,
    repo: GitHubRepoJson,
    treeSha: string,
  ): Promise<string[]> {
    const { data } = await request('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
      owner: repo.owner.login,
      repo: repo.name,
      tree_sha: treeSha,
      recursive: 'true',
    });
    return ((data as { tree?: { path?: string; type?: string }[] }).tree ?? [])
      .filter((entry) => entry.type === 'blob' && typeof entry.path === 'string')
      .map((entry) => entry.path!)
      .filter((path) => !path.startsWith('.github/'));
  }

  /** CE0.8: a repo is empty when GitHub says it has no commits (409 on reading them). */
  private async isEmpty(request: GitHubRequest, repo: GitHubRepoJson): Promise<boolean> {
    try {
      await request('GET /repos/{owner}/{repo}/commits', {
        owner: repo.owner.login,
        repo: repo.name,
        per_page: 1,
      });
      return false;
    } catch (error) {
      if (errorStatus(error) === 409) return true;
      throw error;
    }
  }

  /** GC4.2: the first few names at the repo's root; none when they can't be read. */
  private async rootFiles(request: GitHubRequest, repo: GitHubRepoJson): Promise<string[]> {
    try {
      const { data } = await request('GET /repos/{owner}/{repo}/contents/{path}', {
        owner: repo.owner.login,
        repo: repo.name,
        path: '',
      });
      return Array.isArray(data)
        ? (data as { name?: unknown }[])
            .map((entry) => entry.name)
            .filter((name): name is string => typeof name === 'string')
            .slice(0, MAX_FILES_NAMED)
        : [];
    } catch {
      return [];
    }
  }

  /**
   * CE5.3, CE0.12, GC3: a new private repo, with the user's own token on their account or their organisation, so
   * GitHub applies the user's own right to create repos there. The only place the app's Administration permission is
   * used. Each failure gets its own reason (GC3.1).
   */
  private async createRepo(
    userId: string,
    request: GitHubRequest,
    installation: FreshInstallation,
    access: UserAccess,
    create: { name: string; private: boolean },
  ): Promise<GitHubRepoJson> {
    const org = installation.accountType === 'Organization' ? installation.accountLogin : null;
    const own =
      installation.accountId !== null
        ? installation.accountId === access.id
        : installation.accountLogin.toLowerCase() === access.login.toLowerCase();
    if (!org && !own) {
      throw notYours('You can create repositories only on your own account or your organisations.');
    }
    if (org) await this.checkMembership(userId, request, org);
    const owner = org ?? installation.accountLogin;

    let repo: GitHubRepoJson | null = null;
    for (let attempt = 1; attempt <= MAX_NAME_TRIES && !repo; attempt += 1) {
      const name = attempt === 1 ? create.name : `${create.name}-${attempt}`;
      try {
        // eslint-disable-next-line no-await-in-loop -- tries names one after another
        const response = await request(org ? 'POST /orgs/{org}/repos' : 'POST /user/repos', {
          ...(org ? { org } : {}),
          name,
          private: create.private,
          auto_init: false,
          description: REPO_DESCRIPTION,
        });
        repo = response.data as GitHubRepoJson;
        this.logger.log(`github.repo_created userId=${userId} repoId=${repo.id}`);
      } catch (error) {
        if (errorStatus(error) === 422 && /already exists/i.test(responseReason(error))) {
          // GC3.3: our own repo from a create that didn't finish is reused.
          // eslint-disable-next-line no-await-in-loop -- only on a clash
          repo = await this.reusable(request, owner, name);
          if (repo) this.logger.log(`github.repo_reused userId=${userId} repoId=${repo.id}`);
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- leaves the loop
        throw await this.createFailure(userId, error, installation, org);
      }
    }
    if (!repo) {
      throw githubError(409, GITHUB_ERROR.NAME_TAKEN, 'That name is taken. Try another one.');
    }
    await this.ensureVisible(userId, request, installation, access, repo);
    return repo;
  }

  /** GC3.2: on an organisation, the user must be an active member before anything is created. */
  private async checkMembership(
    userId: string,
    request: GitHubRequest,
    org: string,
  ): Promise<void> {
    let state: string | undefined;
    try {
      const { data } = await request('GET /user/memberships/orgs/{org}', { org });
      state = (data as { state?: string }).state;
    } catch (error) {
      const status = errorStatus(error);
      if (status === 401) {
        await this.dropToken(userId);
        throw notConnected();
      }
      if (status === 404) {
        throw githubError(
          403,
          GITHUB_ERROR.ORG_NO_CREATE,
          `Your GitHub account isn't a member of ${org}. Pick another account, or an empty repository.`,
          { account: org },
        );
      }
      // The app may not be allowed to read memberships (403), or GitHub is busy: creating will tell.
      return;
    }
    if (state && state !== 'active') {
      throw githubError(
        403,
        GITHUB_ERROR.ORG_NO_CREATE,
        `Accept your invitation to ${org} on GitHub first, then try again.`,
        { account: org },
      );
    }
  }

  /** GC3.1: why GitHub refused to create the repo. */
  private async createFailure(
    userId: string,
    error: unknown,
    installation: FreshInstallation,
    org: string | null,
  ): Promise<Error> {
    const status = errorStatus(error);
    if (status === 401) {
      await this.dropToken(userId);
      return notConnected();
    }
    const sso = ssoRequired(error);
    if (sso) return sso;
    this.logger.warn(`github.create_failed userId=${userId} ${describeError(error)}`);
    if (isTransient(error)) return unavailable();
    if (status === 403) {
      if (org && !/resource not accessible by integration/i.test(responseMessage(error))) {
        return githubError(
          403,
          GITHUB_ERROR.ORG_NO_CREATE,
          `${org} doesn't let members create repositories. Ask an owner, or pick an empty one.`,
          { account: org },
        );
      }
      return githubError(
        403,
        GITHUB_ERROR.PERMISSIONS_OUTDATED,
        "Approve the app's updated permissions on GitHub, then try again.",
        { url: installation.settingsUrl },
      );
    }
    if (status === 404) {
      return githubError(
        409,
        GITHUB_ERROR.INSTALLATION_GONE,
        `The ${PRODUCT_NAME} app isn't installed on ${installation.accountLogin} any more.`,
        { account: installation.accountLogin },
      );
    }
    if (status === 422) {
      const reason = responseReason(error).replace(/\.+$/, '');
      return githubError(
        422,
        GITHUB_ERROR.NAME_INVALID,
        reason ? `GitHub didn't accept that name: ${reason}.` : "GitHub didn't accept that name.",
      );
    }
    return githubError(
      503,
      GITHUB_ERROR.UNAVAILABLE,
      'GitHub could not create the repository. Try again.',
    );
  }

  /** GC3.3: an empty repo we made in the last hour (our description) that the user can push to; else null. */
  private async reusable(
    request: GitHubRequest,
    owner: string,
    name: string,
  ): Promise<GitHubRepoJson | null> {
    try {
      const repo = (await request('GET /repos/{owner}/{repo}', { owner, repo: name }))
        .data as GitHubRepoJson;
      const created = repo.created_at ? Date.parse(repo.created_at) : 0;
      const ours =
        repo.description === REPO_DESCRIPTION &&
        Date.now() - created < REUSE_WITHIN_MS &&
        repo.permissions?.push === true &&
        !repo.archived;
      return ours && (await this.isEmpty(request, repo)) ? repo : null;
    } catch {
      return null;
    }
  }

  /**
   * GC3.4: an installation that covers chosen repos only gets the new repo added, and must then see it; otherwise
   * the owner adds it on GitHub (a push would fail later with `repo_removed`).
   */
  private async ensureVisible(
    userId: string,
    request: GitHubRequest,
    installation: FreshInstallation,
    access: UserAccess,
    repo: GitHubRepoJson,
  ): Promise<void> {
    if (installation.selection !== 'selected') return;
    try {
      await request('PUT /user/installations/{installation_id}/repositories/{repository_id}', {
        installation_id: installation.id,
        repository_id: repo.id,
      });
    } catch (error) {
      this.logger.warn(`github.repo_add_failed userId=${userId} ${describeError(error)}`);
    }
    const seen = (
      await this.installationRepos(userId, access, installation, (item) => item.id === repo.id)
    ).some((item) => item.id === repo.id);
    if (!seen) {
      throw githubError(
        409,
        GITHUB_ERROR.REPO_NOT_VISIBLE,
        `Add ${repo.full_name} to the app on GitHub, then try again.`,
        { url: installation.settingsUrl },
      );
    }
  }

  /** `POST /projects/:projectId/github/push`: Sync now (GC11.1: pull, then push), also Retry after a problem. */
  async pushNow(userId: string, project: ProjectEntity): Promise<GitHubProjectDto> {
    this.requireAvailable();
    await this.requirePlan(userId);
    const link = await this.currentLink(project);
    if (!link) throw new NotFoundException({ code: 'GITHUB_NOT_LINKED', message: 'Not linked.' });
    await this.links.update(link.id, {
      status: 'active',
      errorCode: null,
      lastError: null,
      hold: null,
      // Recheck push access (CE5.12) and compare the files even if this version was pushed (a repo change).
      accessCheckedAt: null,
    });
    await this.queue.push(project.id, { now: true });
    return this.state(userId, project);
  }

  /**
   * CE1.19: `POST /projects/:projectId/github/push-anyway`. The owner lets the named files into a public repo. Bound to
   * the findings they were shown: when the held push has moved on, they look again.
   */
  async pushAnyway(
    userId: string,
    project: ProjectEntity,
    body: GitHubPushAnywayRequest,
  ): Promise<GitHubProjectDto> {
    this.requireAvailable();
    await this.requirePlan(userId);
    const link = await this.currentLink(project);
    if (!link) throw new NotFoundException({ code: 'GITHUB_NOT_LINKED', message: 'Not linked.' });
    if (link.hold?.kind !== 'public_secret' || link.hold.key !== body.key) {
      throw githubError(
        409,
        GITHUB_ERROR.HOLD_CHANGED,
        'Your code changed since. Look at the files again.',
      );
    }
    await this.links.update(link.id, {
      confirmedSecrets: [...new Set([...link.confirmedSecrets, ...link.hold.findings])],
    });
    this.logger.log(
      `github.push_anyway projectId=${project.id} userId=${userId} files=${link.hold.files.length}`,
    );
    return this.pushNow(userId, project);
  }

  /**
   * GC11.5 to GC11.7: the owner's answer to what a pull waits for. Bound to the commit they were shown; answers to the
   * same commit add up, since one can raise a conflict and then an access question.
   */
  async resolve(
    userId: string,
    project: ProjectEntity,
    body: GitHubResolveRequest,
  ): Promise<GitHubProjectDto> {
    this.requireAvailable();
    await this.requirePlan(userId);
    const link = await this.currentLink(project);
    if (!link) throw new NotFoundException({ code: 'GITHUB_NOT_LINKED', message: 'Not linked.' });
    const answer = answerTo(link.hold, body);
    if (!answer) {
      throw githubError(
        409,
        GITHUB_ERROR.HOLD_CHANGED,
        'Something changed since. Look at it again, then choose.',
      );
    }
    const before = link.decision?.headSha === answer.headSha ? link.decision : null;
    const decision: GitHubLinkDecision = {
      ...before,
      ...answer,
      ...(answer.files ? { files: { ...before?.files, ...answer.files } } : {}),
    };
    await this.links.update(link.id, { decision });
    this.logger.log(`github.resolved projectId=${project.id} userId=${userId} kind=${body.kind}`);
    return this.pushNow(userId, project);
  }

  /** `DELETE /projects/:projectId/github`: the link goes; the repo stays as it is. */
  async disconnect(userId: string, project: ProjectEntity): Promise<GitHubProjectDto> {
    this.requireAvailable();
    await this.links.delete({ projectId: project.id });
    return this.state(userId, project);
  }

  /**
   * GC6.2: `DELETE /integrations/github/authorization`. Revokes our grant and forgets the user's GitHub sign-in and
   * installations, so they can connect another GitHub account. Links keep pushing (they use the installation).
   */
  async forget(userId: string): Promise<void> {
    this.requireAvailable();
    await this.revokeGrant(userId);
    await this.installations.delete({ userId });
    await this.userCache.forget(userId);
    this.logger.log(`github.authorization_forgotten userId=${userId}`);
  }

  /** CE5.10: account deletion revokes the user's grant; their rows go with the account (cascade). */
  async revokeForAccount(userId: string): Promise<void> {
    if (!this.app.available) return;
    await this.revokeGrant(userId);
  }

  private async revokeGrant(userId: string): Promise<void> {
    try {
      const access = await this.tokens.accessToken(userId);
      if (access) await this.app.revokeGrant(access.token);
    } catch (error) {
      this.logger.warn(`github.revoke_failed userId=${userId} ${describeError(error)}`);
    }
    await this.tokens.remove(userId);
  }
}

/** What the card gets of a hold: no content ids, no hashes. */
function holdDto(hold: GitHubLinkHold): GitHubHoldDto {
  switch (hold.kind) {
    case 'public_secret':
      return { kind: hold.kind, key: hold.key, files: hold.files };
    case 'conflict':
      return {
        kind: hold.kind,
        headSha: hold.headSha,
        files: hold.files.map(({ path, change }) => ({ path, change })),
      };
    default:
      return hold;
  }
}

/** The answer as the pull reads it; null when it isn't one to what's held now, or leaves a file open. */
function answerTo(
  hold: GitHubLinkHold | null,
  body: GitHubResolveRequest,
): GitHubLinkDecision | null {
  if (!hold || hold.kind === 'public_secret') return null;
  const { headSha } = hold;
  if (body.kind === 'access') {
    return hold.kind === 'access_confirm' && hold.key === body.key
      ? { headSha, accessKey: body.key }
      : null;
  }
  if (body.headSha !== headSha) return null;
  if (body.kind === 'replace') return { headSha, replace: true };
  if (hold.kind !== 'conflict') return null;
  const files: NonNullable<GitHubLinkDecision['files']> = {};
  for (const { path, ours } of hold.files) {
    const choice = Object.hasOwn(body.files, path) ? body.files[path] : undefined;
    if (!choice) return null;
    files[path] = { choice, ours };
  }
  return { headSha, files };
}

/** The linked installation's settings page, from the user's stored rows (suspended ones too); null when gone. */
function linkedSettingsUrl(
  link: ProjectGitHubLinkEntity,
  rows: GitHubInstallationEntity[],
): string | null {
  const row = rows.find((installation) => installation.installationId === link.installationId);
  return row
    ? installationSettingsUrl({
        id: row.installationId,
        accountLogin: row.accountLogin,
        accountType: row.accountType,
      })
    : null;
}

/** CE5.2: organisations with SAML single sign-on need the app authorised for SSO first (GitHub's link if given). */
function ssoRequired(error: unknown): HttpException | null {
  if (errorStatus(error) !== 403) return null;
  const header = responseHeader(error, 'x-github-sso');
  if (!header && !/saml|single sign-on|\bsso\b/i.test(responseMessage(error))) return null;
  const url = header?.match(/url=(\S+)/)?.[1];
  return githubError(
    403,
    GITHUB_ERROR.SSO_REQUIRED,
    'Your organisation uses single sign-on. Authorise the app for it on GitHub, then try again.',
    url?.startsWith('https://github.com/') ? { url } : undefined,
  );
}
