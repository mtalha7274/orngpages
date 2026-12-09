import { useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AUTH_ERROR_CODES,
  PRODUCT_NAME,
  SIGNUP_TURNSTILE_ACTION,
  SignupRequestSchema,
  isSignupReturnPath,
} from '@repo/shared';
import { useMutation } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FormAlert } from '@/components/common/FormAlert';
import { fieldAria, FormField } from '@/components/common/FormField';
import { SubmitButton } from '@/components/common/SubmitButton';
import { Input } from '@/components/ui/input';
import { signup } from '@/features/auth/api';
import { broadcastAuthEvent } from '@/features/auth/session';
import { AuthHeading } from '@/features/auth/components/AuthHeading';
import { GoogleSignIn } from '@/features/auth/components/GoogleSignIn';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { PasswordStrengthHint } from '@/features/auth/components/PasswordStrengthHint';
import { type TurnstileHandle, TurnstileWidget } from '@/features/auth/components/TurnstileWidget';
import { heldPrompt } from '@/features/onboarding/start-from-prompt';
import { useSetupCodeNeeded, useSignupOpen, useSingleOwner } from '@/features/platform/api';
import { isApiError } from '@/lib/api/errors';
import { refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';
import { edition } from '@/edition/registry';

/** SIGNUP-ABUSE-PLAN S2.4, S3.4: refusals about the address itself are shown on the email field. */
const EMAIL_FIELD_CODES = new Set<string>([
  AUTH_ERROR_CODES.EMAIL_DISPOSABLE,
  AUTH_ERROR_CODES.EMAIL_DOMAIN_INVALID,
]);

export function Component() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // A project transfer to return to after verification.
  const next = isSignupReturnPath(params.get('next') ?? '') ? params.get('next')! : undefined;
  const nextQuery = next ? `&next=${encodeURIComponent(next)}` : '';
  const form = useForm({
    resolver: zodResolver(SignupRequestSchema),
    defaultValues: { name: '', email: '', password: '' },
    mode: 'onTouched',
  });
  const { errors } = form.formState;
  const password = useWatch({ control: form.control, name: 'password' });

  // U1.4: the description typed on the landing page. It's saved with the account, and the build starts once
  // the email link is opened (on any device).
  const [held] = useState(heldPrompt);
  // S5.3: Turnstile, when a site key is configured (off in dev and E2E).
  const siteKey = env.VITE_TURNSTILE_SITE_KEY;
  const turnstile = useRef<TurnstileHandle>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const singleOwner = useSingleOwner();
  const mutation = useMutation({
    mutationFn: signup,
    meta: { suppressErrorToast: true },
    onSuccess: async ({ email }) => {
      // OS2.1: the owner of a single-owner install is verified on the spot, so they're signed in now rather than
      // told about an email that was never sent. Should that fail, the check-email page keeps trying.
      if (singleOwner && (await refreshAccessToken().catch(() => false))) {
        broadcastAuthEvent({ type: 'login' });
        return;
      }
      void navigate(`/check-email?email=${encodeURIComponent(email)}${nextQuery}`, {
        replace: true,
      });
    },
    onError: (error) => {
      // A Turnstile token works once.
      turnstile.current?.reset();
      // SECURITY-FIXES-PLAN SF9.2: an email that already has an account signs up like any other (its owner gets an
      // email), so there's no "taken" case here.
      if (isApiError(error) && EMAIL_FIELD_CODES.has(error.code)) {
        form.setError('email', { type: 'server', message: error.message });
      }
      // OPEN-SOURCE-PLAN OS2.4.
      if (isApiError(error) && error.code === AUTH_ERROR_CODES.SETUP_CODE_INVALID) {
        form.setError('setupCode', { type: 'server', message: error.message });
      }
    },
  });

  // OPEN-SOURCE-PLAN OS1.1: a single-owner install takes one account, its owner and admin.
  const signupOpen = useSignupOpen();
  // OS2.4: the install's setup code, until its owner exists.
  const setupCodeNeeded = useSetupCodeNeeded();
  const SignupTerms = edition().marketing?.SignupTerms;
  // OS1.3.7: the welcome credits are the hosted product's.
  const billing = edition().billing;
  const emailRefused = errors.email?.type === 'server' || errors.setupCode?.type === 'server';
  const formError =
    mutation.error && !emailRefused
      ? isApiError(mutation.error)
        ? mutation.error.message
        : 'Something went wrong. Please try again.'
      : null;

  if (!signupOpen) {
    return (
      <>
        <AuthHeading
          title="Sign-up is closed"
          description={`This ${PRODUCT_NAME} already has its owner. Log in with that account.`}
        />
        <Link
          to="/login"
          className="flex h-10 w-full items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Log in
        </Link>
      </>
    );
  }

  return (
    <>
      <AuthHeading
        title={
          singleOwner
            ? `Set up your ${PRODUCT_NAME}`
            : held
              ? 'One last step'
              : 'Create your account'
        }
        description={
          singleOwner
            ? 'This first account is the owner and the admin. Sign-up closes once it exists.'
            : held
              ? `Create your ${billing ? 'free ' : ''}account and confirm your email, then your project starts building.`
              : (billing?.signupPitch ?? 'The account you build and publish your sites with.')
        }
      />
      {held && (
        <figure className="mb-7 rounded-2xl bg-card p-4 shadow-soft ring-1 ring-border">
          <figcaption className="text-xs font-medium tracking-[0.06em] text-muted-foreground uppercase">
            Your project
          </figcaption>
          <blockquote className="mt-1.5 line-clamp-3 text-[0.9375rem] leading-snug">
            {held}
          </blockquote>
        </figure>
      )}
      {!setupCodeNeeded && <GoogleSignIn intent="signup" next={next} />}
      <form
        noValidate
        className="space-y-2"
        onSubmit={(event) =>
          void form.handleSubmit((values) =>
            mutation.mutate({
              ...values,
              prompt: next ? undefined : (held ?? undefined),
              next,
              turnstileToken: turnstileToken ?? undefined,
              setupCode: setupCodeNeeded ? values.setupCode : undefined,
            }),
          )(event)
        }
      >
        {formError && <FormAlert>{formError}</FormAlert>}
        <FormField id="name" label="Your name (optional)" error={errors.name}>
          <Input
            autoComplete="name"
            {...fieldAria('name', errors.name)}
            {...form.register('name')}
          />
        </FormField>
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
          hint={<PasswordStrengthHint id="password-strength" password={password} />}
        >
          <PasswordInput
            autoComplete="new-password"
            {...fieldAria('password', errors.password, 'password-strength')}
            {...form.register('password')}
          />
        </FormField>
        {setupCodeNeeded && (
          <div className="transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none starting:translate-y-1 starting:opacity-0">
            <FormField
              id="setupCode"
              label="Setup code"
              error={errors.setupCode}
              hint={
                <p id="setup-code-hint" className="text-xs text-muted-foreground">
                  setup.sh printed it on your server. It’s also SETUP_CODE in self-hosting/.env.
                </p>
              }
            >
              <Input
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                {...fieldAria('setupCode', errors.setupCode, 'setup-code-hint')}
                {...form.register('setupCode')}
              />
            </FormField>
          </div>
        )}
        {siteKey && (
          <TurnstileWidget
            ref={turnstile}
            siteKey={siteKey}
            action={SIGNUP_TURNSTILE_ACTION}
            onToken={setTurnstileToken}
          />
        )}
        <SubmitButton
          className="w-full"
          pending={mutation.isPending}
          disabled={Boolean(siteKey) && !turnstileToken}
        >
          Create account
        </SubmitButton>
      </form>
      {/* Our terms are the hosted product's (OS0.5, OS1.3.7), not a self-hosted install's. */}
      {SignupTerms && !singleOwner && <SignupTerms />}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link
          to={next ? `/login?next=${encodeURIComponent(next)}` : '/login'}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </>
  );
}
