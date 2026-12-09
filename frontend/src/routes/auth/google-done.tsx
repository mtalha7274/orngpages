import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { Navigate, useSearchParams } from 'react-router';
import { waitForAuthStatus } from '@/features/auth/auth-store';
import { sanitizeNextPath } from '@/features/auth/next-path';
import { broadcastAuthEvent } from '@/features/auth/session';
import { discardHeldPrompt, landingAfterSignup } from '@/features/onboarding/start-from-prompt';

/**
 * ANALYTICS-SEO-PLAN AS8.4: where Google sign-in lands. The API already set the session cookie, so the app's usual
 * refresh on load signs this tab in. A new account starts the description or template held from the landing page
 * (kept in this tab across the trip to Google); an existing one goes where it was headed, as log-in does.
 */
export function Component() {
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  const landing = useQuery({
    queryKey: ['google-done', params.toString()],
    queryFn: async () => {
      if ((await waitForAuthStatus()) !== 'authenticated') {
        return '/login?google=failed';
      }
      let to: string;
      if (params.get('new') === '1') {
        to = await landingAfterSignup(queryClient);
      } else {
        discardHeldPrompt();
        to = sanitizeNextPath(params.get('next'));
      }
      broadcastAuthEvent({ type: 'login', to });
      return to;
    },
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  if (landing.data) {
    return <Navigate to={landing.data} replace />;
  }
  return (
    <output className="flex flex-col items-center gap-3 py-6 text-center">
      <LoaderCircle aria-hidden className="size-8 animate-spin text-muted-foreground" />
      <h1 className="text-lg font-medium">Signing you in…</h1>
    </output>
  );
}
