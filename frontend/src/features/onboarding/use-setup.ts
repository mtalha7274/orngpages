import { useQuery } from '@tanstack/react-query';
import type { McpConnectionsResponse, McpHostId } from '@repo/shared/mcp';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import { supabaseAccountQuery } from '@/features/backend/api';
import { useBuilderChat, useHasFeature } from '@/features/auth/hooks';
import { useMcpConnections } from '@/features/mcp/api';
import { heldPrompt } from './start-from-prompt';
import { SETUP_PATHS, type SetupVisit } from './setup-paths';

/**
 * The steps after sign-up (you, 2026-12-23): connect your AI, connect Supabase (where this account may), start
 * building. What's done comes from the account itself, so a reload, Back, or the trip to Supabase never loses the place.
 *
 * On a visit from inside the app, only an app connected since counts: the page waits for a new one.
 */
export function useSetup(visit: SetupVisit | null) {
  const mayUseSupabase = useHasFeature('supabase');
  const [earlier, setEarlier] = useState<ReadonlySet<string> | null>(null);
  const counted = (data: McpConnectionsResponse | undefined) => {
    const rows = data?.connections ?? [];
    if (!visit) return rows;
    return earlier ? rows.filter((row) => !earlier.has(row.id)) : [];
  };
  const connections = useMcpConnections(true, (data) => counted(data).length === 0);
  // Kept from the first answer on (set while rendering: React's way to adjust state to new data).
  if (visit && !earlier && connections.data) {
    setEarlier(new Set(connections.data.connections.map((row) => row.id)));
  }
  const supabase = useQuery({ ...supabaseAccountQuery(), enabled: mayUseSupabase });
  const builderChat = useBuilderChat();
  // Read once: building it by chatting takes it away.
  const [request] = useState(heldPrompt);

  const apps = [...new Set(counted(connections.data).map((row) => row.appName))];
  const organization =
    supabase.data?.connections.find((row) => row.status === 'ok')?.organizationName ?? null;
  const hasSupabase = !visit && mayUseSupabase && supabase.data?.available !== false;
  // Nothing to start with yet: the projects page, where New project offers both ways again.
  const last = apps.length > 0 || (request && builderChat) ? SETUP_PATHS.start : '/projects';
  return {
    visit,
    /** The connected apps' names. */
    apps,
    /** The approved Supabase organization's name. */
    organization,
    hasSupabase,
    /** What's connected is known: before that, nothing says "not connected". */
    ready: !connections.isPending && !(mayUseSupabase && supabase.isPending),
    /** The description typed on the landing page before signing up. */
    request,
    builderChat,
    afterAi: visit ? visit.back : hasSupabase ? SETUP_PATHS.supabase : last,
    afterSupabase: last,
  };
}

export type Setup = ReturnType<typeof useSetup>;

/** What `SetupLayout` hands each step. */
export interface SetupContext {
  setup: Setup;
  /** The app the owner is connecting. */
  host: McpHostId | null;
  pickHost: (id: McpHostId | null) => void;
  /** The open step of that app's guide. */
  guideAt: number;
  setGuideAt: (at: number) => void;
}

export const useSetupContext = () => useOutletContext<SetupContext>();
