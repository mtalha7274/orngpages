import type { ProjectPart, ServerEvent } from '@repo/shared';
import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { appKeys } from '@/features/app/api';
import { storeKeys } from '@/features/app/store-api';
import { capabilitiesKey } from '@/features/capabilities/api';
import { settingsKey, siteIconKey } from '@/features/projects/settings-api';
import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';

/** One query to refresh: `exact` for the keys that are prefixes of many others (`projects`, one project). */
export interface SyncKey {
  queryKey: QueryKey;
  exact?: boolean;
}

/** The events this hook handles. */
export type SyncEvent = Extract<
  ServerEvent,
  { type: 'projects.changed' | 'project.changed' | 'mcp.lease.updated' | 'mcp.connection.updated' }
>;

function partKeys(projectId: string, part: ProjectPart): SyncKey[] {
  const project: SyncKey = { queryKey: queryKeys.project(projectId), exact: true };
  const list: SyncKey = { queryKey: queryKeys.projects(), exact: true };
  const overview: SyncKey = { queryKey: queryKeys.projectOverview() };
  const byPart: Record<ProjectPart, SyncKey[]> = {
    meta: [project, list, overview],
    // A save can rename the project (site.json's name), so the sidebar's list too (2026-12-08).
    code: [{ queryKey: queryKeys.code(projectId) }, project, list, overview],
    publish: [
      project,
      list,
      overview,
      { queryKey: [...queryKeys.project(projectId), 'publish-readiness'] },
    ],
    builder: [
      { queryKey: queryKeys.sessions(projectId) },
      { queryKey: queryKeys.activeRuns(projectId) },
    ],
    domain: [{ queryKey: queryKeys.domain(projectId) }, project],
    log: [{ queryKey: queryKeys.projectLog(projectId) }],
    // MF6: the site's data (Database, Products), what the project has on, the store and the business's details.
    records: [{ queryKey: appKeys.all(projectId) }, { queryKey: queryKeys.dataHome(projectId) }],
    capabilities: [
      { queryKey: capabilitiesKey(projectId) },
      project,
      { queryKey: appKeys.all(projectId) },
    ],
    store: [{ queryKey: storeKeys.overview(projectId) }],
    // SHARED-DATA-PLAN SD6: a link to another project's data starting or ending says `settings` and `records`.
    settings: [
      { queryKey: settingsKey(projectId) },
      // The browser tab icon, set from Settings or by the owner's AI (`set_site_icon`).
      { queryKey: siteIconKey(projectId) },
      project,
      { queryKey: queryKeys.dataHome(projectId) },
    ],
    // EXTERNAL-BACKEND-PLAN: the owner's Supabase: its state, changes and checklist.
    backend: [
      { queryKey: queryKeys.backend(projectId) },
      { queryKey: [...queryKeys.project(projectId), 'publish-readiness'] },
    ],
  };
  return byPart[part];
}

/** MCP-FIRST-PLAN MF5: the queries an event makes stale, each once. */
export function keysFor(event: SyncEvent): SyncKey[] {
  let keys: SyncKey[];
  switch (event.type) {
    case 'projects.changed':
      keys = [
        { queryKey: queryKeys.projects(), exact: true },
        { queryKey: queryKeys.projectOverview() },
      ];
      break;
    case 'project.changed':
      keys = event.parts.flatMap((part) => partKeys(event.projectId, part));
      break;
    case 'mcp.lease.updated':
      keys = [{ queryKey: queryKeys.mcpActivity(event.projectId) }];
      break;
    case 'mcp.connection.updated':
      keys = [{ queryKey: queryKeys.mcpConnections() }];
      break;
  }
  const seen = new Set<string>();
  return keys.filter((key) => {
    const id = JSON.stringify(key);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * MCP-FIRST-PLAN MF5: what a connected AI (or another tab) changes shows at once on every open screen: the sites
 * list, the project, its code, publish state, builder chats, domain, the outside-app banner and Connected apps.
 */
export function useProjectSync() {
  const queryClient = useQueryClient();
  const refresh = (event: SyncEvent) => {
    for (const key of keysFor(event)) {
      void queryClient.invalidateQueries(key);
    }
  };
  useServerEvent('projects.changed', refresh);
  useServerEvent('project.changed', refresh);
  useServerEvent('mcp.lease.updated', refresh);
  useServerEvent('mcp.connection.updated', refresh);
}
