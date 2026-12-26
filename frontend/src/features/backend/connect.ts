import { integrationPath } from '@/features/integrations/paths';
import type {
  BackendConnectResult,
  BackendConnectStart,
  BackendReturnTo,
  FinishBackendConnect,
} from '@repo/shared/backend';
import { type QueryClient, useMutation } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { type LoaderFunctionArgs, replace } from 'react-router';
import { SETUP_PATHS } from '@/features/onboarding/setup-paths';
import { apiRequest } from '@/lib/api/http';
import {
  backendKeys,
  backendOptionsQuery,
  backendQuery,
  finishBackendConnect,
  readBackend,
  readSupabaseAccount,
  startBackendConnect,
  supabaseAccountQuery,
} from './api';

/**
 * EXTERNAL-BACKEND-PLAN EB2.1, EB6.15: the trip to Supabase and back. The owner leaves from a page and comes back to
 * that same page, which finishes the connection itself: no page of its own in between, and nothing moves until what
 * follows is loaded.
 */
interface Trip {
  /** The page it started on. */
  from: string | null;
  /** `cancelled`: the owner said no on Supabase's page. */
  status: 'none' | 'finishing' | 'done' | 'cancelled' | 'failed';
  result: BackendConnectResult | null;
  error: unknown;
}

const NONE: Trip = { from: null, status: 'none', result: null, error: null };
let trip = NONE;
const listeners = new Set<() => void>();
function setTrip(next: Trip): void {
  trip = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useSupabaseTrip = () => useSyncExternalStore(subscribe, () => trip);

const FROM_KEY = 'supabase-connect-from';

/** The page this tab left from. Null with storage blocked: the answer says where to go then. */
function leftFrom(): string | null {
  try {
    const from = sessionStorage.getItem(FROM_KEY);
    return from?.startsWith('/') && !from.startsWith('//') ? from : null;
  } catch {
    return null;
  }
}

/** The project's Supabase page, or the page the owner's AI sent them to. */
export function backendPage(projectId: string, returnTo: BackendReturnTo): string {
  const id = encodeURIComponent(projectId);
  return returnTo === 'ai'
    ? `/connect/supabase?project=${id}`
    : integrationPath(projectId, 'supabase');
}

export const pageAfter = ({ projectId, returnTo }: BackendConnectResult): string =>
  projectId === null || returnTo === 'onboarding'
    ? SETUP_PATHS.supabase
    : backendPage(projectId, returnTo);

/** What Supabase sent back in the address. */
function answerIn(params: URLSearchParams): FinishBackendConnect | null {
  const state = params.get('state');
  if (!state || state.length < 20 || state.length > 200) return null;
  return {
    state,
    code: params.get('code')?.slice(0, 2_000) || undefined,
    error: params.get('error')?.slice(0, 200) || undefined,
  };
}

/** What the page shows next, asked before it changes. An answer from before the approval must not land after it. */
async function loadNext(queryClient: QueryClient, { projectId, returnTo }: BackendConnectResult) {
  if (projectId === null) {
    const { queryKey } = supabaseAccountQuery();
    const account = await readSupabaseAccount();
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, account);
    return;
  }
  const { queryKey } = backendQuery(projectId);
  const state = await readBackend(projectId);
  const organization = state.connections.find((row) => row.status === 'ok');
  if (!state.backend && organization && returnTo === 'dashboard') {
    await queryClient.prefetchQuery(backendOptionsQuery(projectId, organization.id));
  }
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData(queryKey, state);
  void queryClient.invalidateQueries({ queryKey: backendKeys.overview(projectId) });
  void queryClient.invalidateQueries({ queryKey: backendKeys.changes(projectId) });
}

async function finish(queryClient: QueryClient, answer: FinishBackendConnect): Promise<void> {
  const from = leftFrom();
  setTrip({ ...NONE, from, status: 'finishing' });
  try {
    const result = await finishBackendConnect(answer);
    await loadNext(queryClient, result);
    setTrip({
      from,
      result,
      status: result.outcome === 'cancelled' ? 'cancelled' : 'done',
      error: null,
    });
  } catch (error) {
    setTrip({ from, result: null, status: 'failed', error });
  }
}

/**
 * Where Supabase sends the browser back. Our sign-in is a bearer token, so the dashboard (not the API) receives the
 * answer and posts it. The code is replaced in the address right away, so it never lands in History.
 */
export function supabaseCallbackLoader(queryClient: QueryClient) {
  return ({ request }: LoaderFunctionArgs) => {
    const url = new URL(request.url);
    const answer = answerIn(url.searchParams);
    if (!answer) return null;
    void finish(queryClient, answer);
    return replace(leftFrom() ?? url.pathname);
  };
}

/** `page`: where it starts and ends when that isn't the Supabase page (a card in the chat, EB9.3). */
export function useConnectSupabase(
  projectId: string,
  returnTo: BackendReturnTo,
  page = backendPage(projectId, returnTo),
) {
  return useTripToSupabase(page, () => startBackendConnect(projectId, returnTo));
}

export const useConnectSupabaseAccount = () =>
  useTripToSupabase(SETUP_PATHS.supabase, () =>
    apiRequest<BackendConnectStart>('/integrations/supabase/connect', { method: 'POST' }),
  );

/** Off to Supabase to approve, and back. Busy until the page leaves, and again until the answer is in and what follows
 * is loaded; Back from Supabase (from the browser's cache) frees it. */
function useTripToSupabase(page: string, start: () => Promise<BackendConnectStart>) {
  const [leaving, setLeaving] = useState(false);
  const now = useSupabaseTrip();
  const back = now.from === page ? now : NONE;
  const mutation = useMutation({
    mutationFn: start,
    meta: { suppressErrorToast: true },
    onSuccess: ({ url }) => {
      setLeaving(true);
      try {
        sessionStorage.setItem(FROM_KEY, page);
      } catch {
        // Storage blocked: the answer says where to go back to.
      }
      window.location.assign(url);
    },
  });
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
  const finishing = back.status === 'finishing';
  return {
    connect: () => {
      setTrip(NONE);
      mutation.mutate();
    },
    busy: mutation.isPending || leaving || finishing,
    /** Back from Supabase, the connection being made. */
    finishing,
    cancelled: back.status === 'cancelled',
    error: mutation.error ?? back.error,
  };
}
