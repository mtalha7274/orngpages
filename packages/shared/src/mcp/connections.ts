import type { McpScope } from './scopes';

/** MCP-SERVER-PLAN 4.2: one row of Account → Connected apps (`GET /api/v1/mcp-connections`). */
export interface McpConnectionDto {
  id: string;
  appName: string;
  logoUri: string | null;
  scopes: { id: McpScope; label: string }[];
  /** True: every project, including new ones; else `projects`. */
  allProjects: boolean;
  projects: { id: string; name: string }[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface McpConnectionsResponse {
  connections: McpConnectionDto[];
}

/** MCP-SERVER-PLAN 4.7: `GET /api/v1/mcp-connections/projects/:projectId/activity`, for the builder's banner. */
export interface McpProjectActivity {
  /** The outside app changing the project right now, and until when. */
  editing: { clientName: string; until: string } | null;
  /** The latest outside change in the last 10 minutes. */
  lastChange: { clientName: string; at: string; summary: string } | null;
}

/** MCP-SERVER-PLAN 6.4: the admin's read-only view of an account's connections (`GET /admin/users/:id/mcp-connections`). */
export interface AdminMcpConnections {
  connections: {
    id: string;
    appName: string;
    scopes: string[];
    allProjects: boolean;
    projectIds: string[];
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
  }[];
  /** The latest tool calls (names, outcome and time; never contents). */
  recentCalls: {
    id: string;
    tool: string;
    ok: boolean;
    errorCode: string | null;
    projectId: string | null;
    durationMs: number;
    createdAt: string;
  }[];
}
