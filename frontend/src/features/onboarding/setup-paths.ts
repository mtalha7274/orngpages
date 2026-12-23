/** The steps after sign-up, in order. */
export const SETUP_PATHS = {
  ai: '/onboarding/connect',
  supabase: '/onboarding/supabase',
  start: '/onboarding/start',
} as const;

export type SetupStep = keyof typeof SETUP_PATHS;
