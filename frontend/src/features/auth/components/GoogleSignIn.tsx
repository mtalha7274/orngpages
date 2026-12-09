import { GOOGLE_SIGN_IN_ERRORS, type GoogleSignInError } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { FormAlert } from '@/components/common/FormAlert';
import { buttonVariants } from '@/components/ui/button';
import { platformStatusQuery } from '@/features/platform/api';
import { env } from '@/lib/env';
import { cn } from '@/lib/utils';

/** Instagram, Facebook, TikTok and similar in-app browsers: Google refuses sign-in inside them. */
export function isInAppBrowser(
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
) {
  return /FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|BytedanceWebview|Line\/|Snapchat/i.test(
    userAgent,
  );
}

/** Whether "Continue with Google" shows: a self-hosted install says (its keys set, OPEN-SOURCE-PLAN OS2.2.3);
 * the hosted product's dashboard decides with `VITE_GOOGLE_SIGN_IN`. */
export function useGoogleSignIn(): boolean {
  const { data } = useQuery(platformStatusQuery());
  return data?.googleSignIn ?? (data?.singleOwner ? false : env.VITE_GOOGLE_SIGN_IN);
}

function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 18 18" className="size-4">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"
      />
    </svg>
  );
}

/**
 * ANALYTICS-SEO-PLAN AS8.4: "Continue with Google" above the email form on log-in and sign-up. A plain link to the
 * API, which redirects to Google (no Google script on our pages). Hidden unless Google sign-in is set up (`useGoogleSignIn`).
 */
export function GoogleSignIn({ intent, next }: { intent: 'login' | 'signup'; next?: string }) {
  const [params] = useSearchParams();
  const enabled = useGoogleSignIn();
  if (!enabled) {
    return null;
  }
  const code = params.get('google') as GoogleSignInError | null;
  const error = code ? (GOOGLE_SIGN_IN_ERRORS[code] ?? GOOGLE_SIGN_IN_ERRORS.failed) : null;
  const query = new URLSearchParams({ intent, ...(next ? { next } : {}) });
  return (
    <div className="mb-5 flex flex-col gap-4">
      {error && <FormAlert>{error}</FormAlert>}
      {isInAppBrowser() ? (
        <p className="rounded-xl bg-muted px-3.5 py-3 text-sm text-pretty text-muted-foreground">
          Google sign-in doesn’t work inside this app’s browser. Open this page in Safari or Chrome
          to use it, or use your email below.
        </p>
      ) : (
        <a
          href={`${env.VITE_API_BASE_URL}/auth/google/start?${query.toString()}`}
          className={cn(buttonVariants({ variant: 'outline' }), 'w-full gap-2.5')}
        >
          <GoogleMark />
          Continue with Google
        </a>
      )}
      <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
