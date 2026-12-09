import { GITHUB_ERROR, type GitHubErrorDetails } from '@repo/shared';
import { CircleAlert, ExternalLink, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/errors';

export type ConnectMode = 'auto' | 'install' | 'authorize';

/** What the card can do about a failed action; each error code picks one (GITHUB-CONNECT-PLAN GC3.1). */
export interface GitHubErrorHandlers {
  connect: (mode: ConnectMode) => void;
  /** Runs the failed action again. */
  retry?: () => void;
  /** ORG_NO_CREATE: switch to "Existing empty one". */
  useExisting?: () => void;
  /** REPO_NOT_EMPTY: switch to "New repository". */
  createNew?: () => void;
  /** The repo the action was about, for "Add {repo} to the app on GitHub". */
  repo?: string;
  busy?: boolean;
}

type Action = { label: string; href: string } | { label: string; onClick: () => void } | null;

export function errorMessage(error: unknown): string {
  return isApiError(error) ? error.message : 'Something went wrong. Try again.';
}

export function errorCode(error: unknown): string | null {
  return isApiError(error) ? error.code : null;
}

export function errorDetails(error: unknown): GitHubErrorDetails {
  if (!isApiError(error) || typeof error.details !== 'object' || error.details === null) return {};
  const details = error.details as Record<string, unknown>;
  return {
    account: typeof details.account === 'string' ? details.account : undefined,
    url: typeof details.url === 'string' ? details.url : undefined,
    files: Array.isArray(details.files)
      ? details.files.filter((file): file is string => typeof file === 'string')
      : undefined,
  };
}

/** NAME_INVALID and NAME_TAKEN: the fix is the name field, so the form focuses it instead of offering a button. */
export function isNameError(error: unknown): boolean {
  const code = errorCode(error);
  return code === GITHUB_ERROR.NAME_INVALID || code === GITHUB_ERROR.NAME_TAKEN;
}

function actionFor(error: unknown, handlers: GitHubErrorHandlers): Action {
  const { url } = errorDetails(error);
  switch (errorCode(error)) {
    case GITHUB_ERROR.NOT_CONNECTED:
      return { label: 'Connect GitHub', onClick: () => handlers.connect('auto') };
    case GITHUB_ERROR.INSTALLATION_GONE:
      return { label: 'Install again', onClick: () => handlers.connect('install') };
    case GITHUB_ERROR.PERMISSIONS_OUTDATED:
      return url ? { label: 'Review on GitHub', href: url } : null;
    case GITHUB_ERROR.SSO_REQUIRED:
      return url ? { label: 'Open GitHub', href: url } : null;
    case GITHUB_ERROR.ORG_NO_CREATE:
      return handlers.useExisting
        ? { label: 'Use an existing empty one', onClick: handlers.useExisting }
        : null;
    case GITHUB_ERROR.REPO_NOT_EMPTY:
      return handlers.createNew
        ? { label: 'Create a new one instead', onClick: handlers.createNew }
        : null;
    case GITHUB_ERROR.REPO_NOT_VISIBLE:
      return url
        ? {
            label: handlers.repo
              ? `Add ${handlers.repo} to the app on GitHub`
              : 'Add it to the app on GitHub',
            href: url,
          }
        : null;
    case GITHUB_ERROR.NAME_INVALID:
    case GITHUB_ERROR.NAME_TAKEN:
      return null;
    default: {
      const retryable =
        errorCode(error) === GITHUB_ERROR.UNAVAILABLE || !isApiError(error) || error.isRetryable;
      return retryable && handlers.retry ? { label: 'Try again', onClick: handlers.retry } : null;
    }
  }
}

/** GC9.3: a failed action's reason, in the card under its button (not only a toast), with the fix for its code. */
export function GitHubError({
  error,
  handlers,
}: {
  error: unknown;
  handlers: GitHubErrorHandlers;
}) {
  const message = errorMessage(error);
  const files = errorCode(error) === GITHUB_ERROR.REPO_NOT_EMPTY ? errorDetails(error).files : [];
  // GC4.2: name the files, unless the server's sentence already does.
  const unnamed = (files ?? []).filter((file) => !message.includes(file));
  const action = actionFor(error, handlers);

  return (
    <div
      role="alert"
      className="space-y-2.5 rounded-lg bg-destructive/[0.06] px-3.5 py-3 text-[0.8125rem]"
    >
      <p className="flex gap-2 text-foreground/90">
        <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-destructive" />
        <span>{message}</span>
      </p>
      {unnamed.length > 0 && (
        <p className="pl-5.5 text-xs text-muted-foreground">
          Has <span className="font-mono text-foreground/80">{unnamed.join(', ')}</span>
        </p>
      )}
      {action && (
        <div className="pl-5.5">
          {'href' in action ? (
            <Button size="sm" variant="outline" asChild>
              <a href={action.href} target="_blank" rel="noreferrer">
                {action.label}
                <ExternalLink />
              </a>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={action.onClick}
              disabled={handlers.busy}
              type="button"
            >
              {handlers.busy && <Loader2 className="animate-spin" />}
              {action.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
