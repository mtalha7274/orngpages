import {
  type AnswerBackendChange,
  BACKEND_ERROR,
  type BackendChange,
  type BackendChanges,
  type BackendConnectResult,
  type BackendConnectStart,
  type BackendOptions,
  type BackendOverviewDto,
  type BackendReturnTo,
  type ChooseBackend,
  type FinishBackendConnect,
  type ProjectBackendState,
  type SupabaseAccount,
} from '@repo/shared/backend';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { isApiError } from '@/lib/api/errors';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/backend`;

/** Supabase makes a project in a minute or two: slower than our usual wait for an answer. */
const SUPABASE_WAIT_MS = 60_000;
const STARTING_POLL_MS = 3_000;

export const backendKeys = {
  all: (projectId: string) => queryKeys.backend(projectId),
  state: (projectId: string) => [...queryKeys.backend(projectId), 'state'] as const,
  overview: (projectId: string) => [...queryKeys.backend(projectId), 'overview'] as const,
  changes: (projectId: string) => [...queryKeys.backend(projectId), 'changes'] as const,
  options: (projectId: string, connectionId: string) =>
    [...queryKeys.backend(projectId), 'options', connectionId] as const,
};

/** EXTERNAL-BACKEND-PLAN EB6.1: how the project's Supabase is doing. Follows it by itself while it starts. */
export const backendQuery = (projectId: string) =>
  queryOptions({
    queryKey: backendKeys.state(projectId),
    queryFn: ({ signal }) => apiRequest<ProjectBackendState>(base(projectId), { signal }),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.backend?.status === 'starting' ? STARTING_POLL_MS : false,
  });

export const backendOverviewQuery = (projectId: string) =>
  queryOptions({
    queryKey: backendKeys.overview(projectId),
    queryFn: ({ signal }) =>
      apiRequest<BackendOverviewDto>(`${base(projectId)}/overview`, {
        signal,
        timeoutMs: SUPABASE_WAIT_MS,
      }),
    staleTime: 30_000,
    // EB6.14: once shown it stays, and only what changed is updated in place.
    gcTime: Infinity,
    refetchOnWindowFocus: true,
  });

export const backendChangesQuery = (projectId: string) =>
  queryOptions({
    queryKey: backendKeys.changes(projectId),
    queryFn: ({ signal }) => apiRequest<BackendChanges>(`${base(projectId)}/changes`, { signal }),
    staleTime: 15_000,
    // An answer that's still running settles on the server; the event says so, this is for a missed one.
    refetchInterval: (query) =>
      query.state.data?.changes.some((row) => row.status === 'running') ? STARTING_POLL_MS : false,
  });

export const backendOptionsQuery = (projectId: string, connectionId: string) =>
  queryOptions({
    queryKey: backendKeys.options(projectId, connectionId),
    queryFn: ({ signal }) =>
      apiRequest<BackendOptions>(
        `${base(projectId)}/options?connectionId=${encodeURIComponent(connectionId)}`,
        { signal, timeoutMs: SUPABASE_WAIT_MS },
      ),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

export function finishBackendConnect(body: FinishBackendConnect): Promise<BackendConnectResult> {
  return apiRequest('/integrations/supabase/callback', {
    method: 'POST',
    body,
    timeoutMs: SUPABASE_WAIT_MS,
  });
}

/** EB6.8: the account's own approvals, before there is a project (the steps after sign-up). */
export const supabaseAccountQuery = () =>
  queryOptions({
    queryKey: queryKeys.supabaseAccount(),
    queryFn: ({ signal }) => apiRequest<SupabaseAccount>('/integrations/supabase', { signal }),
    refetchOnWindowFocus: true,
  });

export function useConnectSupabase(projectId: string, returnTo: BackendReturnTo) {
  return useLeaveForSupabase('project', () =>
    apiRequest<BackendConnectStart>(`${base(projectId)}/connect`, {
      method: 'POST',
      body: { returnTo },
    }),
  );
}

export const useConnectSupabaseAccount = () =>
  useLeaveForSupabase('setup', () =>
    apiRequest<BackendConnectStart>('/integrations/supabase/connect', { method: 'POST' }),
  );

/** Where this tab's trip to Supabase started, for the way back when something goes wrong there. */
const FROM_KEY = 'supabase-connect-from';
export function leftFromSetup(): boolean {
  try {
    return sessionStorage.getItem(FROM_KEY) === 'setup';
  } catch {
    return false;
  }
}

/** Off to Supabase to approve. Busy until the page leaves; Back from Supabase (from the browser's cache) frees it. */
function useLeaveForSupabase(from: 'project' | 'setup', start: () => Promise<BackendConnectStart>) {
  const [leaving, setLeaving] = useState(false);
  const mutation = useMutation({
    mutationFn: start,
    meta: { suppressErrorToast: true },
    onSuccess: ({ url }) => {
      setLeaving(true);
      try {
        sessionStorage.setItem(FROM_KEY, from);
      } catch {
        // Storage blocked: the way back is the projects page.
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
  return {
    connect: () => mutation.mutate(),
    busy: mutation.isPending || leaving,
    error: mutation.error,
  };
}

/** Every step that answers with the new state: choose, wake up, try again. */
function useStateMutation<T>(projectId: string, send: (input: T) => Promise<ProjectBackendState>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    meta: { suppressErrorToast: true },
    onSuccess: (state) => {
      queryClient.setQueryData(backendKeys.state(projectId), state);
      void queryClient.invalidateQueries({ queryKey: backendKeys.overview(projectId) });
      // The Secrets page comes with it.
      void queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId), exact: true });
    },
  });
}

export const useChooseBackend = (projectId: string) =>
  useStateMutation(projectId, (body: ChooseBackend) =>
    apiRequest<ProjectBackendState>(base(projectId), {
      method: 'POST',
      body,
      timeoutMs: SUPABASE_WAIT_MS,
    }),
  );

export const useWakeBackend = (projectId: string) =>
  useStateMutation(projectId, () =>
    apiRequest<ProjectBackendState>(`${base(projectId)}/wake`, {
      method: 'POST',
      timeoutMs: SUPABASE_WAIT_MS,
    }),
  );

export const useCheckBackend = (projectId: string) =>
  useStateMutation(projectId, () =>
    apiRequest<ProjectBackendState>(`${base(projectId)}/check`, {
      method: 'POST',
      timeoutMs: SUPABASE_WAIT_MS,
    }),
  );

export function useDisconnectBackend(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest(base(projectId), { method: 'DELETE', timeoutMs: SUPABASE_WAIT_MS }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: backendKeys.all(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
    },
  });
}

export function useAnswerChange(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: AnswerBackendChange & { id: string }) =>
      apiRequest<BackendChange>(`${base(projectId)}/changes/${encodeURIComponent(id)}/answer`, {
        method: 'POST',
        body,
        timeoutMs: SUPABASE_WAIT_MS,
      }),
    meta: { suppressErrorToast: true },
    // A refusal means the list is out of date too (answered in another tab, expired).
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: backendKeys.all(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
    },
  });
}

export function useBackendStep(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean | 'remove' }) =>
      apiRequest(
        `${base(projectId)}/steps/${encodeURIComponent(id)}`,
        done === 'remove' ? { method: 'DELETE' } : { method: 'POST', body: { done } },
      ),
    onMutate: ({ id, done }) => {
      queryClient.setQueryData(
        backendKeys.overview(projectId),
        (old: BackendOverviewDto | undefined) =>
          old && {
            ...old,
            steps:
              done === 'remove'
                ? old.steps.filter((step) => step.id !== id)
                : old.steps.map((step) =>
                    step.id === id
                      ? { ...step, doneAt: done ? new Date().toISOString() : null }
                      : step,
                  ),
          },
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: backendKeys.overview(projectId) }),
  });
}

/** The server's own words when it has some. */
export function backendErrorMessage(error: unknown): string {
  return isApiError(error) && error.status >= 400 && error.status < 600 && error.code !== 'INTERNAL'
    ? error.message
    : 'Supabase isn’t answering right now. Try again in a minute.';
}

export const needsReconnect = (error: unknown) =>
  isApiError(error) && error.code === BACKEND_ERROR.RECONNECT;
