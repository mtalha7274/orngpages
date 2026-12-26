import { z } from 'zod';

/**
 * CODE-EXPORT-PLAN (CE): the contract between the Code view, the download, exported forms and GitHub. Request bodies
 * are zod schemas (the API validates them); responses are plain types. Routes are under the API's `/api/v1` prefix.
 */

// ---------------------------------------------------------------------------------------------------------------
// CE1: the Code view (editing, locks)
// ---------------------------------------------------------------------------------------------------------------

/** The most paths an owner can lock from the AI (CE1.13.1). A folder lock ends with `/` (`src/sections/`). */
export const MAX_LOCKED_PATHS = 200;

/** `PUT /projects/:projectId/code/locks`. Locking needs a plan; unlocking always works (CE1.13.6). */
export const SetCodeLocksRequestSchema = z.object({
  paths: z.array(z.string().min(1).max(300)).max(MAX_LOCKED_PATHS),
});
export type SetCodeLocksRequest = z.infer<typeof SetCodeLocksRequestSchema>;

export interface CodeLocksDto {
  /** Locked files and folders (a folder ends with `/`). */
  paths: string[];
}

/** Extra fields on `GET /projects/:projectId/code` (`CodeTreeDto`) for the Code view. */
export interface CodeViewMeta {
  /** CE1.13: paths locked from the AI. */
  lockedPaths: string[];
  /** CE1.15: whether the owner's plan allows editing (saving, file operations, locking). Viewing always works. */
  canEdit: boolean;
}

/** CE1.19: warnings a successful owner save comes back with (saved anyway). */
export interface CodeSaveWarning {
  file: string;
  code: 'SECRET_LIKE';
  message: string;
}

/** CE1.18: what a save would change about who can see data, for the owner to confirm. */
export interface CodeSaveConfirmation {
  message: string;
  /** One line per change ("Anyone can now see: Orders", "12 orders won't show any more"). */
  details: string[];
}

/** The error code `PUT …/code/files` and `PUT …/code/locks` answer with when editing needs a plan (403). */
export const PLAN_REQUIRED = 'PLAN_REQUIRED';

// ---------------------------------------------------------------------------------------------------------------
// CE2, CE3: download
// ---------------------------------------------------------------------------------------------------------------

/** `GET /projects/:projectId/code/export`: what the download holds, for the Download dialog. */
export interface CodeExportInfoDto {
  versionId: string;
  /** Root folder name in the zip (the project's slug). */
  slug: string;
  fileCount: number;
  imageCount: number;
  /** Uncompressed bytes, images included. */
  totalBytes: number;
  /** False when images were over the limit and stay as links (CE0.6). */
  imagesBundled: boolean;
  /** Pages that need OrngPages and are left out of the static build until CE10 (record and app pages). */
  outsidePages: string[];
  /** Where exported forms post (CE4.1). */
  formEndpoint: string;
}

/** `POST /projects/:projectId/code/export/link`: a one-time download link (CE3.3), 2 minutes, single use. */
export interface CodeExportLinkDto {
  /** Absolute URL; the browser downloads it natively (`GET /api/v1/code-export/:token`). */
  url: string;
  expiresAt: string;
}

// ---------------------------------------------------------------------------------------------------------------
// CE4: forms from another host
// ---------------------------------------------------------------------------------------------------------------

/** At most this many sites where an exported form may post from. */
export const MAX_FORM_ORIGINS = 10;

/** `PUT /projects/:projectId/form-origins`. `https://` origins, plus `http://localhost:<port>`. */
export const SetFormOriginsRequestSchema = z.object({
  origins: z.array(z.string().min(1).max(300)).max(MAX_FORM_ORIGINS),
});
export type SetFormOriginsRequest = z.infer<typeof SetFormOriginsRequestSchema>;

export interface FormOriginsDto {
  origins: string[];
  /** The endpoint exported forms post to: `<APP_URL>/api/v1/forms/<projectId>`. */
  endpoint: string;
  /** CLONE-IMPORT-PLAN LF4.3: the owner's own address their forms post to instead (Formspree, Zapier, their server);
   * null when submissions come to Leads. */
  ownEndpoint: string | null;
}

/** LF4.3: `PUT /projects/:projectId/form-origins/own-endpoint`. Null switches back to Leads. */
export const SetOwnFormEndpointRequestSchema = z.object({
  url: z.string().trim().min(1).max(500).nullable(),
});
export type SetOwnFormEndpointRequest = z.infer<typeof SetOwnFormEndpointRequestSchema>;

// ---------------------------------------------------------------------------------------------------------------
// CE5: GitHub
// ---------------------------------------------------------------------------------------------------------------

export type GitHubLinkStatus = 'active' | 'paused' | 'error' | 'disconnected';

/**
 * CE1.19: a push to a public repo, held because files look like they contain a secret key. Nothing was sent; the owner
 * says "Push anyway" for exactly what `key` stands for, so another secret later asks again.
 */
export interface GitHubSecretHoldDto {
  kind: 'public_secret';
  key: string;
  /** The files' names, never what was found in them. */
  files: string[];
}

/** GC10.1: a commit someone made on GitHub or on their computer. */
export interface GitHubCommitDto {
  sha: string;
  url: string;
  /** The message's first line. */
  message: string;
  author: string;
}

/** GC10.5: files changed both here and on GitHub. Nothing came in or went out; the owner picks a version of each. */
export interface GitHubConflictHoldDto {
  kind: 'conflict';
  /** The commit they were shown: the choice is for this one only. */
  headSha: string;
  files: { path: string; change: 'both' | 'deleted_on_github' | 'deleted_here' }[];
}

/** GC10.6: a commit the site can't take (it doesn't build, or breaks a rule). Pushes wait, so it isn't buried. */
export interface GitHubBlockedHoldDto {
  kind: 'pull_blocked';
  headSha: string;
  commit: GitHubCommitDto | null;
  file: string | null;
  line: number | null;
  /** What to fix, in plain words. */
  message: string;
}

/** GC10.7: a commit that changes who can see the app's data, waiting for the yes a hand save asks for (CE1.18). */
export interface GitHubAccessHoldDto {
  kind: 'access_confirm';
  headSha: string;
  key: string;
  details: string[];
}

export type GitHubHoldDto =
  GitHubSecretHoldDto | GitHubConflictHoldDto | GitHubBlockedHoldDto | GitHubAccessHoldDto;

/** GC10.8: what the last pull brought into the draft. */
export interface GitHubPullDto {
  at: string;
  /** Newest last; the first few of `total`. */
  commits: GitHubCommitDto[];
  total: number;
  /** Files that changed in the project. */
  files: string[];
  /** Files that didn't come in, and why. */
  ignored: { path: string; reason: string }[];
  /** CE1.19: files that came in and look like they contain a secret key. */
  secretFiles: string[];
  /** The version it was saved as (Undo is there); null when nothing changed. */
  versionId: string | null;
}

export interface GitHubLinkDto {
  repoFullName: string;
  repoUrl: string;
  branch: string;
  private: boolean;
  status: GitHubLinkStatus;
  lastError: string | null;
  /** Why it's paused or failing (`plan`, `access_lost`, `app_removed`, `branch_protected`, `secret_blocked`, ...); null when fine. */
  errorCode: string | null;
  lastCommitSha: string | null;
  lastCommitUrl: string | null;
  lastPushedAt: string | null;
  /** True while a push is queued or running. */
  pending: boolean;
  /** The linked installation's settings page on GitHub; null when the installation is gone. */
  settingsUrl: string | null;
  /** What the sync waits for the owner to decide; null when nothing. */
  hold: GitHubHoldDto | null;
  /** GC10.8: null until something came in from GitHub. */
  lastPull: GitHubPullDto | null;
}

export interface GitHubInstallationDto {
  id: number;
  accountLogin: string;
  accountType: 'User' | 'Organization';
  /** GITHUB-CONNECT-PLAN GC4.4: `selected` means repos must be added to the app on GitHub to show up. */
  repositorySelection: 'all' | 'selected';
  /** The installation's settings page on GitHub (change repo access, approve new permissions). */
  settingsUrl: string;
}

/** GC2.2: an install an organisation member asked for, waiting for an owner. */
export interface GitHubPendingApprovalDto {
  accountLogin: string;
  requestedAt: string;
}

/**
 * GITHUB-CONNECT-PLAN GC3.1: why a GitHub action failed, as the error `code`, so the card shows the fix. Extra facts
 * come in the error's `details` ({@link GitHubErrorDetails}).
 */
export const GITHUB_ERROR = {
  /** No usable authorisation (never connected, revoked, expired): Connect GitHub. */
  NOT_CONNECTED: 'GITHUB_NOT_CONNECTED',
  /** The app isn't installed on that account any more (`details.account`): Install again. */
  INSTALLATION_GONE: 'GITHUB_INSTALLATION_GONE',
  /** The installation lacks a permission the app now asks for (`details.url`): Review on GitHub. */
  PERMISSIONS_OUTDATED: 'GITHUB_PERMISSIONS_OUTDATED',
  /** The organisation doesn't let members create repos (`details.account`): pick an existing empty one. */
  ORG_NO_CREATE: 'GITHUB_ORG_NO_CREATE',
  /** The organisation enforces single sign-on (`details.url`). */
  SSO_REQUIRED: 'GITHUB_SSO_REQUIRED',
  /** GitHub refused the name (`message` says why): edit the name. */
  NAME_INVALID: 'GITHUB_NAME_INVALID',
  NAME_TAKEN: 'GITHUB_NAME_TAKEN',
  /** GC0.3: the repo has files (`details.files`, the first few): create a new one instead. */
  REPO_NOT_EMPTY: 'GITHUB_REPO_NOT_EMPTY',
  /** GC3.4: the repo exists but the app can't see it (`details.url`, the installation settings): add it there. */
  REPO_NOT_VISIBLE: 'GITHUB_REPO_NOT_VISIBLE',
  /** CE1.19: what the owner said yes to isn't what's held any more; the card shows what is. */
  HOLD_CHANGED: 'GITHUB_HOLD_CHANGED',
  /** GitHub busy or down: try again. */
  UNAVAILABLE: 'GITHUB_FAILED',
} as const;
export type GitHubErrorCode = (typeof GITHUB_ERROR)[keyof typeof GITHUB_ERROR];

export interface GitHubErrorDetails {
  account?: string;
  url?: string;
  files?: string[];
}

/** GC2.3: where the connect flow started, so the callback returns there. `settings` is GitHub's page under Integrations. */
export type GitHubReturnTo = 'code' | 'settings';

/** `GET /projects/:projectId/github`. */
export interface GitHubProjectDto {
  /** False when the GitHub App isn't configured on this server (env missing). */
  available: boolean;
  /** CE0.4: GitHub comes with a plan. */
  allowed: boolean;
  /** The user has authorised the app (a GitHub account is connected). */
  connected: boolean;
  /** The connected GitHub account's login. */
  githubLogin: string | null;
  /** GC1.1: checked with GitHub when the card opens (at most once a minute), so uninstalled accounts are gone. */
  installations: GitHubInstallationDto[];
  /** GC2.2: organisation installs waiting for an owner's approval. */
  pendingApprovals: GitHubPendingApprovalDto[];
  link: GitHubLinkDto | null;
}

export interface GitHubRepoDto {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  /** False when GitHub reports a size above zero (it has files). Zero isn't proof of empty: linking checks again
   * (GC4.1). Linkable only when empty (CE0.8, GC0.3) and the user can push (CE5.3). */
  empty: boolean;
  canPush: boolean;
  /** GC4.5: read-only on GitHub, so it can't be picked. */
  archived: boolean;
}

/** `POST /integrations/github/connect`: where to send the browser (install + authorise, with a one-time `state`). */
export const GitHubConnectRequestSchema = z.object({
  projectId: z.uuid(),
  /** `auto` (default): when the user is already connected, their installations are read from GitHub right away and
   * nothing opens; otherwise as `install`. `install`: install the app on an account, then authorise ("Add an
   * account"). `authorize`: only the authorisation step, for an install started on GitHub's own page ("Finish
   * connecting") or a lapsed authorisation (CE5.2). */
  mode: z.enum(['auto', 'install', 'authorize']).optional(),
  /** GC2.3: where to come back to after GitHub (default `code`). */
  returnTo: z.enum(['code', 'settings']).optional(),
});
export type GitHubConnectRequest = z.infer<typeof GitHubConnectRequestSchema>;
export interface GitHubConnectDto {
  /** Where to send the browser; null when `auto` found the user's installations and nothing more is needed. */
  url: string | null;
}

/** `POST /integrations/github/callback`: the frontend callback page posts what GitHub returned. */
export const GitHubCallbackRequestSchema = z.object({
  code: z.string().min(1).max(200).optional(),
  state: z.string().min(1).max(200).optional(),
  installationId: z.coerce.number().int().positive().optional(),
  setupAction: z.enum(['install', 'update', 'request']).optional(),
});
export type GitHubCallbackRequest = z.infer<typeof GitHubCallbackRequestSchema>;
export interface GitHubCallbackDto {
  /** `pending_approval`: an organisation owner must approve the install (setup_action=request). */
  result: 'connected' | 'pending_approval';
  projectId: string | null;
  /** GC2.3: where the flow started. */
  returnTo: GitHubReturnTo;
}

/** GC6.2: `DELETE /integrations/github/authorization` forgets the user's GitHub sign-in (and revokes our grant), so
 * they can connect another GitHub account. Linked repos keep pushing (pushes use the installation). */

/** `POST /projects/:projectId/github/link`: an existing empty repo, or a new private one. */
export const GitHubLinkRequestSchema = z.union([
  z.object({
    installationId: z.number().int().positive(),
    repoId: z.number().int().positive(),
    /** GC0.3 (revisited 2026-11-06): the repo has files that aren't this site's; replace them with the site in one
     * new commit (their history stays). Without it, such a repo answers REPO_NOT_EMPTY. */
    replace: z.boolean().optional(),
  }),
  z.object({
    installationId: z.number().int().positive(),
    create: z.object({
      name: z
        .string()
        .min(1)
        .max(100)
        .regex(/^[A-Za-z0-9._-]+$/),
      private: z.boolean().default(true),
    }),
  }),
]);
export type GitHubLinkRequest = z.infer<typeof GitHubLinkRequestSchema>;

/** CE1.19: `POST /projects/:projectId/github/push-anyway`: yes to the secret-looking files `key` stands for. */
export const GitHubPushAnywayRequestSchema = z.object({ key: z.string().regex(/^[0-9a-f]{64}$/) });
export type GitHubPushAnywayRequest = z.infer<typeof GitHubPushAnywayRequestSchema>;

/**
 * GC10.5 to GC10.7: `POST /projects/:projectId/github/resolve`: the owner's answer to what a pull waits for, bound to the
 * commit they were shown. `replace`: this project's version goes on top as a new commit; the other work stays in the
 * repo's history.
 */
export const GitHubResolveRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('conflict'),
    headSha: z.string().regex(/^[0-9a-f]{40}$/),
    files: z.record(z.string().max(300), z.enum(['github', 'ours'])),
  }),
  z.object({ kind: z.literal('access'), key: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.object({ kind: z.literal('replace'), headSha: z.string().regex(/^[0-9a-f]{40}$/) }),
]);
export type GitHubResolveRequest = z.infer<typeof GitHubResolveRequestSchema>;
