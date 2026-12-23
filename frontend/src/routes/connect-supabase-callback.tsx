import type { BackendConnectResult, FinishBackendConnect } from '@repo/shared/backend';
import { PRODUCT_NAME } from '@repo/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  backendErrorMessage,
  backendKeys,
  finishBackendConnect,
  leftFromSetup,
} from '@/features/backend/api';
import { Progress } from '@/features/backend/ConnectSteps';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import { SETUP_PATHS } from '@/features/onboarding/setup-paths';
import { queryKeys } from '@/lib/api/query-keys';

/** What Supabase sent, read once and then taken out of the address bar (the code never lands in History). */
function takeParams(): FinishBackendConnect | null {
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const state = params.get('state');
  if (!state || state.length < 20 || state.length > 200) return null;
  return {
    state,
    code: params.get('code')?.slice(0, 2_000) || undefined,
    error: params.get('error')?.slice(0, 200) || undefined,
  };
}

/** Read once per page load (React may run initialisers twice in development; the address bar is already clean then). */
let taken: FinishBackendConnect | null | undefined;
function takeParamsOnce(): FinishBackendConnect | null {
  if (taken === undefined) taken = takeParams();
  return taken;
}

/** Back to where the connect started: the project's Supabase tab, the page the owner's AI sent them to, or the steps
 * after sign-up (EB6.8). */
function backTo({ projectId, returnTo, outcome }: BackendConnectResult): string {
  if (projectId === null) {
    return `${SETUP_PATHS.supabase}${outcome === 'cancelled' ? '?cancelled' : ''}`;
  }
  const id = encodeURIComponent(projectId);
  return returnTo === 'ai' ? `/connect/supabase?project=${id}` : `/projects/${id}/backend`;
}

/**
 * EXTERNAL-BACKEND-PLAN EB2.1: where Supabase sends the browser back after the owner approved or cancelled. Our
 * sign-in is a bearer token, so this page (not the API) receives the answer and posts it.
 */
export function Component() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useState(takeParamsOnce);
  const [error, setError] = useState<string | null>(() =>
    params
      ? null
      : 'Nothing came back from Supabase. Connect again from your project’s Supabase tab.',
  );
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !params) return;
    started.current = true;
    const run = async () => {
      try {
        const result = await finishBackendConnect(params);
        await queryClient.invalidateQueries({
          queryKey: result.projectId
            ? backendKeys.all(result.projectId)
            : queryKeys.supabaseAccount(),
        });
        await navigate(backTo(result), { replace: true });
      } catch (caught) {
        setError(backendErrorMessage(caught));
      }
    };
    void run();
  }, [navigate, params, queryClient]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="flex w-full max-w-sm animate-rise flex-col items-center gap-4 text-center motion-reduce:animate-none">
        <SupabaseMark className="size-8" />
        {error ? (
          <>
            <p role="alert" className="text-sm text-muted-foreground">
              {error}
            </p>
            <Button asChild variant="outline">
              {leftFromSetup() ? (
                <Link to={SETUP_PATHS.supabase}>Back to setup</Link>
              ) : (
                <Link to="/projects">Back to your projects</Link>
              )}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm font-medium">Connecting Supabase</p>
            <ul className="flex flex-col gap-2.5 text-left text-[13px]">
              <Progress done>Back from Supabase</Progress>
              <Progress>Linking it to {PRODUCT_NAME}</Progress>
            </ul>
          </>
        )}
      </div>
    </main>
  );
}
