import { PRODUCT_NAME } from '@repo/shared';
import type { GitHubLinkErrorCode, GitHubLinkHold } from '../../database/entities';

/** CE5.8: a push that can't go on until the owner (or GitHub) changes something. Transient errors aren't these. */
export class GitHubPushError extends Error {
  constructor(
    readonly code: GitHubLinkErrorCode,
    detail: string,
    /** The file GitHub refused, when it's known (GC7.1). */
    readonly file: string | null = null,
    /** What the owner has to decide before the push goes on (CE1.19). */
    readonly hold: GitHubLinkHold | null = null,
  ) {
    super(detail);
    this.name = 'GitHubPushError';
  }
}

export function errorStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
}

export function isStatus(error: unknown, status: number): boolean {
  return errorStatus(error) === status;
}

/** GitHub's own message (never request headers: Octokit errors carry them, so they're never logged whole, CE5.11). */
export function responseMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown } } } | null)?.response?.data;
  if (typeof data?.message === 'string') return data.message.slice(0, 300);
  return error instanceof Error ? error.message.slice(0, 300) : '';
}

/** GitHub's more specific reason for a 422 (`errors[0].message`), else its message. */
export function responseReason(error: unknown): string {
  const data = (error as { response?: { data?: { errors?: unknown } } } | null)?.response?.data;
  const first = Array.isArray(data?.errors) ? (data.errors[0] as unknown) : null;
  if (typeof first === 'string') return first.slice(0, 200);
  const message = (first as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message.slice(0, 200) : responseMessage(error);
}

/** One response header of a failed request (lower case name). */
export function responseHeader(error: unknown, name: string): string | null {
  const headers = (error as { response?: { headers?: Record<string, unknown> } } | null)?.response
    ?.headers;
  const value = headers?.[name];
  return typeof value === 'string' ? value : null;
}

/** 403 or 429 because of a rate limit (primary or secondary). */
export function isRateLimited(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === 429) return true;
  return (
    status === 403 &&
    (/rate limit/i.test(responseMessage(error)) ||
      responseHeader(error, 'x-ratelimit-remaining') === '0')
  );
}

/** GitHub busy or out of reach: no status (network), 5xx or a rate limit. */
export function isTransient(error: unknown): boolean {
  const status = errorStatus(error);
  return status === null || status >= 500 || isRateLimited(error);
}

/** GC7.1: push protection refused content because it looks like a secret (409). */
export function isSecretBlocked(error: unknown): boolean {
  return isStatus(error, 409) && /secret/i.test(responseMessage(error));
}

/** GC7.3: classic branch protection or a ruleset refused the change. */
export function isBranchRule(error: unknown): boolean {
  return /protected branch|branch protection|repository rule violations/i.test(
    responseMessage(error),
  );
}

/** For logs: status and message only. */
export function describeError(error: unknown): string {
  const status = errorStatus(error);
  return `${status ?? 'error'} ${responseMessage(error)}`.trim();
}

/** A GitHub answer that a retry won't fix, as one of our codes; null for transient ones (5xx, rate limits, network). */
export function classifyPushError(error: unknown): GitHubLinkErrorCode | null {
  if (error instanceof GitHubPushError) return error.code;
  const status = errorStatus(error);
  const message = responseMessage(error);
  if (isSecretBlocked(error)) return 'secret_blocked';
  if (status === 404) return 'repo_removed';
  if (status === 403 && /archived/i.test(message)) return 'repo_archived';
  if (isBranchRule(error)) return 'branch_protected';
  if (isRateLimited(error)) return null;
  if (status === 401 || status === 403) return 'permission';
  if (status === 422 && /too large|exceeds/i.test(message)) return 'too_large';
  return null;
}

/** CE5.8: what the GitHub card says, in plain words. `file`: the file GitHub refused (GC7.1). */
export function plainError(
  code: GitHubLinkErrorCode,
  branch: string,
  file: string | null = null,
): string {
  switch (code) {
    case 'plan':
      return 'GitHub sync comes with a plan. Pushes start again when you choose one.';
    case 'access_lost':
      return "Your GitHub account can't push to this repository any more. Reconnect, or ask for write access.";
    case 'suspended':
      return `The ${PRODUCT_NAME} app is suspended on this GitHub account. Unsuspend it on GitHub to resume.`;
    case 'app_removed':
      return `The ${PRODUCT_NAME} app was removed from this GitHub account. Install it again to keep pushing here.`;
    case 'repo_removed':
      return `${PRODUCT_NAME} can't reach this repository any more. Add it to the app on GitHub, or pick another one.`;
    case 'repo_deleted':
      return 'This repository was deleted on GitHub. Pick or create another one.';
    case 'repo_archived':
      return 'This repository is archived, so it is read-only. Unarchive it on GitHub, then Retry.';
    case 'branch_protected':
      return `${branch} is protected. Allow the ${PRODUCT_NAME} bot to push to ${branch} in the branch rules, then Retry.`;
    case 'permission':
      return `The ${PRODUCT_NAME} app doesn't have permission to write to this repository. Reconnect to grant it.`;
    case 'too_large':
      return "A file is over GitHub's 100 MB limit. Images that large stay as links.";
    case 'secret_blocked':
      return `GitHub blocked a push because ${file ?? 'a file'} looks like it contains a secret key. Move it to Secrets, then Retry.`;
    case 'public_secret':
      return `This repository is public, and ${file ?? 'a file'} looks like it contains a secret key. Nothing was pushed. Move the key to Secrets, or push anyway if it's meant to be public.`;
    case 'conflict':
      return `${file ?? 'A file'} changed both here and on GitHub. Choose which version to keep; until then nothing is synced.`;
    case 'pull_blocked':
      return `The latest work on GitHub can't come in yet${file ? ` because of ${file}` : ''}. Fix it there and push again, or put ${PRODUCT_NAME}'s version back on top.`;
    case 'access_confirm':
      return 'The latest work on GitHub changes who can see your data. Check it, then let it in.';
    default:
      return "GitHub isn't answering right now. We'll keep trying.";
  }
}

/** Codes the owner fixes by connecting again (the card shows Reconnect rather than only Retry). */
export const RECONNECT_CODES: readonly GitHubLinkErrorCode[] = [
  'access_lost',
  'app_removed',
  'repo_removed',
  'repo_deleted',
  'permission',
];
