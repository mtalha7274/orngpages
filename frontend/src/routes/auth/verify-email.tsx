import { AUTH_ERROR_CODES } from '@repo/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LinkIcon, LoaderCircle } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { InlineError } from '@/components/common/InlineError';
import { buttonVariants } from '@/components/ui/button';
import { sanitizeNextPath } from '@/features/auth/next-path';
import { verifyEmail } from '@/features/auth/api';
import { useAuthStore } from '@/features/auth/auth-store';
import { AuthHeading } from '@/features/auth/components/AuthHeading';
import { broadcastAuthEvent } from '@/features/auth/session';
import { holdPromptForSignup, landingAfterSignup } from '@/features/onboarding/start-from-prompt';
import { isApiError } from '@/lib/api/errors';

const EXPIRED_CODES = new Set<string>([
  AUTH_ERROR_CODES.TOKEN_EXPIRED,
  AUTH_ERROR_CODES.TOKEN_INVALID,
]);

export function Component() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const queryClient = useQueryClient();

  // A query (not a mutation) so the single-use token is sent once, even with StrictMode double effects. The link
  // signs the owner in, then the landing description saved at signup starts building (U1.4).
  const verification = useQuery({
    queryKey: ['verify-email', token],
    queryFn: async () => {
      const { pendingPrompt, next, ...session } = await verifyEmail({ token });
      useAuthStore.getState().setSession(session);
      if (pendingPrompt) {
        holdPromptForSignup(pendingPrompt);
      }
      const to = next ? sanitizeNextPath(next) : await landingAfterSignup(queryClient);
      // The tab that signed up (still on "check your inbox") reloads to the same place.
      broadcastAuthEvent({ type: 'login', to });
      return to;
    },
    enabled: Boolean(token),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });

  if (token && verification.isPending) {
    return (
      <output className="flex flex-col items-center gap-3 py-6 text-center">
        <LoaderCircle aria-hidden className="size-8 animate-spin text-muted-foreground" />
        <h1 className="text-lg font-medium">Verifying your email…</h1>
      </output>
    );
  }

  if (verification.isSuccess) {
    return <Navigate to={verification.data} replace />;
  }

  if (!token || (isApiError(verification.error) && EXPIRED_CODES.has(verification.error.code))) {
    return (
      <div className="text-center">
        <LinkIcon aria-hidden className="mx-auto mb-4 size-10 text-muted-foreground" />
        <AuthHeading
          title="This link has expired"
          description="Verification links work once. Log in and we'll help you get a new one."
        />
        <Link to="/login" className={buttonVariants({ className: 'w-full' })}>
          Log in
        </Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="sr-only">Verify your email</h1>
      <InlineError
        message={
          isApiError(verification.error)
            ? verification.error.message
            : "We couldn't verify your email."
        }
        onRetry={() => void verification.refetch()}
      />
    </>
  );
}
