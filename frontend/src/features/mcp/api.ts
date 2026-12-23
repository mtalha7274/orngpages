import type {
  McpConnectionsResponse,
  McpConsentDecision,
  McpConsentResult,
  McpConsentView,
} from '@repo/shared/mcp';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

/** MCP-SERVER-PLAN 4.2: the pending request the consent page shows. */
export function useMcpConsent(requestId: string | null) {
  return useQuery({
    queryKey: queryKeys.mcpConsent(requestId ?? ''),
    queryFn: () => apiRequest<McpConsentView>(`/oauth/consent/${encodeURIComponent(requestId!)}`),
    enabled: Boolean(requestId),
    retry: false,
    staleTime: Infinity,
  });
}

export function useMcpConsentDecision(requestId: string) {
  return useMutation({
    mutationFn: (decision: McpConsentDecision) =>
      apiRequest<McpConsentResult>(`/oauth/consent/${encodeURIComponent(requestId)}`, {
        method: 'POST',
        body: decision,
      }),
  });
}

/** How often a screen waiting for a new connection checks again. */
export const CONNECTION_POLL_MS = 5000;

/**
 * The owner's connected apps. `waiting`: the screen is waiting for one (the connect card). The consent page's event
 * usually arrives at once, but one sent while this tab's live connection was down (a server restart, a sleeping
 * laptop) is lost, so while waiting it also checks every few seconds and whenever the tab comes back into view.
 */
export function useMcpConnections(
  enabled: boolean,
  waiting?: (data: McpConnectionsResponse | undefined) => boolean,
) {
  const polling = (data: McpConnectionsResponse | undefined) => (waiting ? waiting(data) : false);
  return useQuery<McpConnectionsResponse>({
    queryKey: queryKeys.mcpConnections(),
    queryFn: () => apiRequest<McpConnectionsResponse>('/mcp-connections'),
    enabled,
    refetchInterval: (query) => (polling(query.state.data) ? CONNECTION_POLL_MS : false),
    // Without `waiting`, the app's usual rule (`shouldRefetchOnFocus`: no) stays.
    refetchOnWindowFocus: (query) => (polling(query.state.data) ? 'always' : false),
  });
}

export function useRevokeMcpConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/mcp-connections/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.mcpConnections() }),
  });
}

/** MC0.3: the owner takes the project back from an outside app. */
export function takeOverProject(projectId: string) {
  return apiRequest(`/mcp-connections/projects/${encodeURIComponent(projectId)}/take-over`, {
    method: 'POST',
  });
}

/** MF3.4: the approval page pre-ticks this project for the next 15 minutes. Best effort: it's only a convenience. */
export function rememberConnecting(projectId: string): void {
  void apiRequest('/mcp-connections/connecting', { method: 'POST', body: { projectId } }).catch(
    () => undefined,
  );
}

/** What the owner typed on the landing page before signing up, kept for their own AI (`null` clears it). */
export function saveOwnerRequest(text: string | null): Promise<void> {
  return apiRequest('/mcp-connections/request', { method: 'PUT', body: { text } });
}
