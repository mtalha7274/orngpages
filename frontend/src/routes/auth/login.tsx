import { PRODUCT_NAME } from '@repo/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { AUTH_ERROR_CODES, LoginRequestSchema } from '@repo/shared';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FormAlert } from '@/components/common/FormAlert';
import { fieldAria, FormField } from '@/components/common/FormField';
import { SubmitButton } from '@/components/common/SubmitButton';
import { Input } from '@/components/ui/input';
import { login } from '@/features/auth/api';
import { useAuthStore } from '@/features/auth/auth-store';
import { AuthHeading } from '@/features/auth/components/AuthHeading';
import { GoogleSignIn, useGoogleSignIn } from '@/features/auth/components/GoogleSignIn';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { sanitizeNextPath } from '@/features/auth/next-path';
import { broadcastAuthEvent } from '@/features/auth/session';
import { useCountdown } from '@/hooks/use-countdown';
import { discardHeldPrompt } from '@/features/onboarding/start-from-prompt';
import { useSignupOpen } from '@/features/platform/api';
import { isApiError } from '@/lib/api/errors';

const DEFAULT_RETRY_SECONDS = 30;

export function Component() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const retry = useCountdown();
  const signupOpen = useSignupOpen();
  const google = useGoogleSignIn();
  const form = useForm({
    resolver: zodResolver(LoginRequestSchema),
    defaultValues: { email: '', password: '' },
    mode: 'onTouched',
  });
  const { errors } = form.formState;

  const mutation = useMutation({
    mutationFn: login,
    meta: { suppressErrorToast: true },
    onSuccess: (session) => {
      useAuthStore.getState().setSession(session);
      broadcastAuthEvent({ type: 'login' });
      // U1.4: only a new account's first build starts by itself; a description held before logging in is dropped.
      discardHeldPrompt();
      void navigate(sanitizeNextPath(searchParams.get('next')), { replace: true });
    },
    onError: (error, { email }) => {
      if (isApiError(error) && error.code === AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED) {
        void navigate(
          `/check-email?email=${encodeURIComponent(email)}&next=${encodeURIComponent(sanitizeNextPath(searchParams.get('next')))}`,
        );
        return;
      }
      if (isApiError(error) && error.status === 429) {
        retry.start(error.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS);
      }
    },
  });

  let formError: string | null = null;
  if (mutation.error) {
    if (isApiError(mutation.error) && mutation.error.status === 429) {
      formError =
        retry.remaining > 0 ? `Too many attempts. Try again in ${retry.remaining}s.` : null;
    } else if (
      isApiError(mutation.error) &&
      mutation.error.code === AUTH_ERROR_CODES.INVALID_CREDENTIALS
    ) {
      formError = `That email and password don't match. Try again, or reset your password.${
        google ? ' Signed up with Google? Use Continue with Google.' : ''
      }`;
    } else {
      formError = isApiError(mutation.error)
        ? mutation.error.message
        : 'Something went wrong. Please try again.';
    }
  }

  return (
    <>
      <AuthHeading title="Welcome back" description="Log in to keep working on your project." />
      <GoogleSignIn intent="login" next={sanitizeNextPath(searchParams.get('next'))} />
      <form
        noValidate
        className="space-y-2"
        onSubmit={(event) => void form.handleSubmit((values) => mutation.mutate(values))(event)}
      >
        {formError && <FormAlert>{formError}</FormAlert>}
        <FormField id="email" label="Email" error={errors.email}>
          <Input
            type="email"
            autoComplete="email"
            inputMode="email"
            {...fieldAria('email', errors.email)}
            {...form.register('email')}
          />
        </FormField>
        <FormField
          id="password"
          label="Password"
          error={errors.password}
          labelAction={
            <Link
              to="/forgot-password"
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
          }
        >
          <PasswordInput
            autoComplete="current-password"
            {...fieldAria('password', errors.password)}
            {...form.register('password')}
          />
        </FormField>
        <SubmitButton
          className="w-full"
          pending={mutation.isPending}
          disabled={retry.remaining > 0}
        >
          Log in
        </SubmitButton>
      </form>
      {/* OPEN-SOURCE-PLAN OS1.1: a single-owner install with its owner takes no more accounts. */}
      {signupOpen && (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          New to {PRODUCT_NAME}?{' '}
          <Link
            to={`/signup?next=${encodeURIComponent(sanitizeNextPath(searchParams.get('next')))}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </p>
      )}
    </>
  );
}
