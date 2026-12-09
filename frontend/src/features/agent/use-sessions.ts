import type { AgentSession } from '@repo/shared/agent';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';
import { createSession, sessionsQuery, updateSession } from './api';

const CHAT_PARAM = 'chat';

/** A project's chats (A8.1.4), kept live by `agent.session.updated` / `agent.run.updated` on `/events`. */
export function useSessions(projectId: string) {
  const queryClient = useQueryClient();
  const query = useQuery(sessionsQuery(projectId));
  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.sessions(projectId) }),
    [queryClient, projectId],
  );
  useServerEvent('agent.session.updated', (event) => {
    if (event.projectId === projectId) {
      void invalidate();
    }
  });
  useServerEvent('agent.run.updated', (event) => {
    if (event.projectId === projectId) {
      void invalidate();
    }
  });

  const create = useMutation({
    mutationFn: () => createSession(projectId),
    onSuccess: (created) => {
      queryClient.setQueryData<AgentSession[]>(queryKeys.sessions(projectId), (current) => [
        created,
        ...(current ?? []),
      ]);
    },
  });
  const update = useMutation({
    mutationFn: (input: { sessionId: string; title?: string; archived?: boolean }) =>
      updateSession(projectId, input.sessionId, { title: input.title, archived: input.archived }),
    onSuccess: (updated) => {
      queryClient.setQueryData<AgentSession[]>(queryKeys.sessions(projectId), (current) =>
        (current ?? []).map((session) => (session.id === updated.id ? updated : session)),
      );
    },
  });

  const sessions = query.data ?? [];
  return {
    sessions,
    active: sessions.filter((session) => session.status === 'ACTIVE'),
    archived: sessions.filter((session) => session.status === 'ARCHIVED'),
    isLoading: query.isPending,
    isError: query.isError,
    refetch: query.refetch,
    create: create.mutateAsync,
    creating: create.isPending,
    rename: (sessionId: string, title: string) => update.mutateAsync({ sessionId, title }),
    archive: (sessionId: string, archived = true) => update.mutateAsync({ sessionId, archived }),
  };
}

/**
 * The open chat (A8.1.5): `?chat=<id>` is the source of truth. Without one, the most recently active chat
 * opens, and a project with no chats at all gets a fresh one.
 */
export function useCurrentSession(projectId: string) {
  const sessions = useSessions(projectId);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const requested = searchParams.get(CHAT_PARAM);
  // Not `setSearchParams`, which drops the hash: the phone builder keeps its tab there (`#preview`).
  const writeChat = useCallback(
    (sessionId: string, replace: boolean) => {
      const next = new URLSearchParams(window.location.search);
      next.set(CHAT_PARAM, sessionId);
      void navigate({ search: `?${next.toString()}`, hash: window.location.hash }, { replace });
    },
    [navigate],
  );
  const creatingRef = useRef(false);
  /** The chat id last written to the URL: written once, never retried, so a navigation that drops the param
   * (a hash change, a route transition) can't turn this effect into a loop. */
  const syncedRef = useRef<string | null>(null);

  const select = useCallback((sessionId: string) => writeChat(sessionId, false), [writeChat]);

  const current =
    sessions.sessions.find((session) => session.id === requested) ?? sessions.active[0] ?? null;

  useEffect(() => {
    if (sessions.isLoading || sessions.isError) {
      return;
    }
    if (current && requested !== current.id) {
      if (syncedRef.current === current.id) {
        return;
      }
      syncedRef.current = current.id;
      writeChat(current.id, true);
      return;
    }
    if (!current && !creatingRef.current) {
      creatingRef.current = true;
      void sessions
        .create()
        .then((created) => select(created.id))
        .finally(() => {
          creatingRef.current = false;
        });
    }
    // `sessions` is a fresh object every render; only the values below matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, requested, sessions.isLoading, sessions.isError]);

  const startNewChat = useCallback(async () => {
    const created = await sessions.create();
    select(created.id);
  }, [sessions, select]);

  return { ...sessions, current, select, startNewChat };
}
