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
