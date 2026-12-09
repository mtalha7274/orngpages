import { isSignupReturnPath } from '@repo/shared';
import { MailCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { AuthHeading } from '@/features/auth/components/AuthHeading';
import { ResendVerificationButton } from '@/features/auth/components/ResendVerificationButton';
import { broadcastAuthEvent } from '@/features/auth/session';
import { discardHeldPrompt, heldPrompt } from '@/features/onboarding/start-from-prompt';
import { refreshAccessToken } from '@/lib/api/http';

const CHECK_EVERY_MS = 5_000;
const STOP_CHECKING_AFTER_MS = 30 * 60_000;

/**
 * CHAT-RELIABILITY-PLAN R5.3: the link may be opened in another browser or on a phone. This browser signed up, so
 * once the email is verified anywhere, `refresh` trades its signup cookie for a session; `RequireGuest` then
 * moves on. Checked on focus and every few seconds while the tab is visible (a reload checks on boot).
 */
function useSignInOnceVerified(): void {
  useEffect(() => {
    const startedAt = Date.now();
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== 'visible') {
        return;
      }
      if (Date.now() - startedAt > STOP_CHECKING_AFTER_MS) {
        stopped = true;
        return;
      }
      try {
        if (await refreshAccessToken()) {
          stopped = true;
          // The other browser started the held description; it must not start again here.
          discardHeldPrompt();
          broadcastAuthEvent({ type: 'login' });
        }
      } catch {
        // Offline or a server error: the next check tries again.
      }
    };
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const onVisible = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);
}

/** After signup (or logging in before verifying): the account works once the email link is opened. */
export function Component() {
  const [searchParams] = useSearchParams();
  const email = searchParams.get('email') ?? '';
  // A project invitation: once verified (here or anywhere), this tab goes back there.
  const next = isSignupReturnPath(searchParams.get('next') ?? '')
    ? searchParams.get('next')!
    : undefined;
  const [held] = useState(heldPrompt);
  useSignInOnceVerified();

  if (!email) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="text-center">
      <MailCheck aria-hidden className="mx-auto mb-4 size-10 text-primary" />
      <AuthHeading
        title="Check your inbox"
        description={
          <>
            We sent a link to <span className="font-medium text-foreground">{email}</span>. Open it
            to
            {held ? ' finish signing up, and your project starts building.' : ' finish signing up.'}
          </>
        }
      />
      <ResendVerificationButton email={email} next={next} />
      <p className="mt-6 text-sm text-muted-foreground">
        Wrong email?{' '}
        <Link
          to={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Sign up again
        </Link>
      </p>
      {/* SF9.2: sign-up never says an email has an account; this is for anyone who remembers they do. */}
      <p className="mt-2 text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link
          to={next ? `/login?next=${encodeURIComponent(next)}` : '/login'}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </div>
  );
}
