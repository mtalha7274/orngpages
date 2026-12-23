/** The steps after sign-up, in order. */
export const SETUP_PATHS = {
  ai: '/onboarding/connect',
  supabase: '/onboarding/supabase',
  start: '/onboarding/start',
} as const;

export type SetupStepId = keyof typeof SETUP_PATHS;

export function setupStepOf(pathname: string): SetupStepId {
  if (pathname === SETUP_PATHS.supabase) return 'supabase';
  return pathname === SETUP_PATHS.start ? 'start' : 'ai';
}

/**
 * Connecting one more AI, or the first one later, from inside the app: the same full steps as after sign-up (you,
 * 2026-12-23: never in the builder's chat), for that project, and back to it.
 */
export interface SetupVisit {
  /** Ticked for the owner on the approval page. Null from the account page: all projects. */
  projectId: string | null;
  /** Where the owner came from. */
  back: string;
}

export const connectAiPath = (projectId?: string) =>
  `${SETUP_PATHS.ai}?${projectId ? `project=${encodeURIComponent(projectId)}` : 'from=account'}`;

export function setupVisitOf(pathname: string, params: URLSearchParams): SetupVisit | null {
  if (setupStepOf(pathname) !== 'ai') return null;
  const projectId = params.get('project');
  if (projectId) return { projectId, back: `/projects/${encodeURIComponent(projectId)}` };
  return params.get('from') === 'account'
    ? { projectId: null, back: '/account#connected-apps' }
    : null;
}
