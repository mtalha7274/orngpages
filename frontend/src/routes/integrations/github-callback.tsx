import type { GitHubCallbackRequest, GitHubReturnTo } from '@repo/shared';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  connectGitHub,
  connectingProject,
  connectingReturnTo,
  finishGitHubCallback,
  githubReturnPath,
} from '@/features/github/api';
import { GitHubMark } from '@/features/github/GitHubMark';
import { isApiError } from '@/lib/api/errors';

type View =
  | { kind: 'working' }
  | { kind: 'pending' }
  | { kind: 'finish' }
  | { kind: 'error'; message: string };

const SETUP_ACTIONS = new Set(['install', 'update', 'request']);

/** What GitHub returned, read once and then removed from the address bar (CE5.2: never in History or Sentry). */
function takeParams(): GitHubCallbackRequest {
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const installationId = Number(params.get('installation_id'));
  const setupAction = params.get('setup_action');
  return {
    code: params.get('code') ?? undefined,
    state: params.get('state') ?? undefined,
    installationId:
      Number.isInteger(installationId) && installationId > 0 ? installationId : undefined,
    setupAction:
      setupAction && SETUP_ACTIONS.has(setupAction)
        ? (setupAction as GitHubCallbackRequest['setupAction'])
        : undefined,
  };
}

/** Read once per page load (React may run initialisers twice in development; the address bar is already clean then). */
let taken: GitHubCallbackRequest | null = null;
function takeParamsOnce(): GitHubCallbackRequest {
  taken ??= takeParams();
  return taken;
}

function initialView(params: GitHubCallbackRequest): View {
  if (params.state) return { kind: 'working' };
  // No state of ours: an install started on GitHub's own page, or nothing at all.
  return params.code || params.installationId
    ? { kind: 'finish' }
    : {
        kind: 'error',
        message: "Nothing came back from GitHub. Start again from your project's GitHub card.",
      };
}

/** GC2.3: the Code view reopens the card; Settings opens at its GitHub section. */
function backTo(projectId: string, returnTo: GitHubReturnTo) {
  return {
    path: githubReturnPath(projectId, returnTo),
    state: returnTo === 'code' ? { openGitHub: projectId } : null,
  };
}

/**
 * CODE-EXPORT-PLAN CE5.2: where GitHub sends the browser back. Our sign-in is a bearer token, so this page (not the
 * API) receives GitHub's answer and posts it, after taking `code` and `state` out of the address bar. Without our
 * state (an install started on GitHub's own page), it offers "Finish connecting", which restarts with one.
 */
export function Component() {
  const navigate = useNavigate();
  const [params] = useState(takeParamsOnce);
  const [view, setView] = useState<View>(() => initialView(params));
  const started = useRef(false);
  const finish = useMutation({
    mutationFn: (projectId: string) =>
      connectGitHub({ projectId, mode: 'authorize', returnTo: connectingReturnTo() }),
    onSuccess: ({ url }) => {
      if (url) window.location.assign(url);
    },
    onError: (error) =>
      setView({ kind: 'error', message: isApiError(error) ? error.message : 'Try again.' }),
  });

  useEffect(() => {
    if (started.current || !params.state) return;
    started.current = true;
    const run = async () => {
      try {
        const result = await finishGitHubCallback(params);
        if (!result.projectId) {
          if (result.result === 'pending_approval') setView({ kind: 'pending' });
          else await navigate('/projects', { replace: true });
          return;
        }
        // Back to the card that started it; a pending install shows there as "Waiting for ... to approve" (GC2.2).
        const back = backTo(result.projectId, result.returnTo);
        await navigate(back.path, { replace: true, state: back.state });
      } catch (error) {
        setView({
          kind: 'error',
          message: isApiError(error) ? error.message : 'GitHub could not be connected. Try again.',
        });
      }
    };
    void run();
  }, [navigate, params]);

  const projectId = connectingProject();
  const back = projectId ? backTo(projectId, connectingReturnTo()) : null;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm space-y-4 text-center">
        <GitHubMark className="mx-auto size-7 text-foreground" />
        {view.kind === 'working' && (
          <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Connecting GitHub
          </p>
        )}
        {view.kind === 'pending' && (
          <>
            <p className="text-sm">Waiting for your organisation to approve the app.</p>
            <p className="text-sm text-muted-foreground">
              Once an owner approves it on GitHub, the account shows up in your project's GitHub
              card.
            </p>
            <Button asChild variant="outline">
              <Link to="/projects">Back to your projects</Link>
            </Button>
          </>
        )}
        {view.kind === 'finish' && (
          <>
            <p className="text-sm">
              The app is installed. One more step links it to your account here.
            </p>
            {projectId ? (
              <Button onClick={() => finish.mutate(projectId)} disabled={finish.isPending}>
                {finish.isPending && <Loader2 className="animate-spin" />}
                Finish connecting
              </Button>
            ) : (
              <Button asChild>
                <Link to="/projects">Open a project, then Code, then GitHub</Link>
              </Button>
            )}
          </>
        )}
        {view.kind === 'error' && (
          <>
            <p className="text-sm text-muted-foreground">{view.message}</p>
            <Button asChild variant="outline">
              <Link to={back?.path ?? '/projects'} state={back?.state}>
                Back
              </Link>
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
