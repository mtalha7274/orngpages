export interface ContactFilters {
  status?: string[];
  q?: string;
  /** CLONE-IMPORT-PLAN LF3.1: one form's leads. */
  form?: string;
}

/** Every query key in the app. Project-scoped keys share the `['projects', projectId]` prefix. */
export const queryKeys = {
  currentUser: () => ['me'] as const,
  /** OPEN-SOURCE-PLAN OS1.1: `GET /platform/status` (public). */
  platformStatus: () => ['platform-status'] as const,
  /** MCP-SERVER-PLAN: Account → Connected apps, and a pending consent request. */
  mcpConnections: () => ['mcp-connections'] as const,
  supabaseAccount: () => ['supabase-account'] as const,
  mcpConsent: (requestId: string) => ['mcp-consent', requestId] as const,
  mcpActivity: (projectId: string) => ['projects', projectId, 'mcp-activity'] as const,
  /** MCP-FIRST-PLAN MF4: the shared log with the owner's AI. */
  /** EXTERNAL-BACKEND-PLAN: the owner's Supabase: its state, changes and checklist. */
  backend: (projectId: string) => ['projects', projectId, 'backend'] as const,
  projectLog: (projectId: string) => ['projects', projectId, 'log'] as const,
  /** SHARED-DATA-PLAN SD6: where the project's data lives (its own, or another project's). */
  dataHome: (projectId: string) => ['projects', projectId, 'data-home'] as const,
  projects: () => ['projects'] as const,
  /** Not under `['projects', …]`: that prefix is for one project's keys. */
  projectOverview: () => ['project-overview'] as const,
  project: (projectId: string) => ['projects', projectId] as const,
  code: (projectId: string) => ['projects', projectId, 'code'] as const,
  /** OPEN-SOURCE-PLAN OS5: the Terminal's state and its folder's last save. */
  terminal: (projectId: string) => ['projects', projectId, 'terminal'] as const,
  codePreview: (projectId: string) => ['projects', projectId, 'code', 'preview'] as const,
  /** CODE-EXPORT-PLAN CE1: the Code view's files, versions and one version's files (all under `code`). */
  codeTree: (projectId: string) => ['projects', projectId, 'code', 'tree'] as const,
  codeVersions: (projectId: string) => ['projects', projectId, 'code', 'versions'] as const,
  codeVersionFiles: (projectId: string, versionId: string) =>
    ['projects', projectId, 'code', 'versions', versionId, 'files'] as const,
  sessions: (projectId: string) => ['projects', projectId, 'sessions'] as const,
  sessionMessages: (projectId: string, sessionId: string) =>
    ['projects', projectId, 'sessions', sessionId, 'messages'] as const,
  activeRuns: (projectId: string) => ['projects', projectId, 'runs', 'active'] as const,
  domain: (projectId: string) => ['projects', projectId, 'domain'] as const,
  /** The Leads tab. */
  contacts: (projectId: string, filters: ContactFilters = {}) =>
    ['projects', projectId, 'contacts', 'list', filters] as const,
  contact: (projectId: string, contactId: string) =>
    ['projects', projectId, 'contacts', 'detail', contactId] as const,
  subscription: () => ['billing', 'subscription'] as const,
  credits: () => ['billing', 'credits'] as const,
  usage: () => ['billing', 'usage'] as const,
  fairness: () => ['billing', 'fairness'] as const,
  notifications: () => ['notifications'] as const,
};
