import { zodResolver } from '@hookform/resolvers/zod';
import { AUTH_ERROR_CODES, PasswordSchema } from '@repo/shared';
import { useMutation } from '@tanstack/react-query';
import { CircleCheck, LinkIcon } from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { FormAlert } from '@/components/common/FormAlert';
import { fieldAria, FormField } from '@/components/common/FormField';
import { SubmitButton } from '@/components/common/SubmitButton';
import { buttonVariants } from '@/components/ui/button';
import { resetPassword } from '@/features/auth/api';
import { AuthHeading } from '@/features/auth/components/AuthHeading';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { PasswordStrengthHint } from '@/features/auth/components/PasswordStrengthHint';
import { isApiError } from '@/lib/api/errors';

const ResetFormSchema = z
  .object({ password: PasswordSchema, confirmPassword: z.string() })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: "Passwords don't match",
  });

const EXPIRED_CODES = new Set<string>([
  AUTH_ERROR_CODES.TOKEN_EXPIRED,
  AUTH_ERROR_CODES.TOKEN_INVALID,
]);

function ExpiredLink() {
  return (
    <div className="text-center">
      <LinkIcon aria-hidden className="mx-auto mb-4 size-10 text-muted-foreground" />
      <AuthHeading
        title="This link has expired"
        description="Reset links work once and expire after an hour. We can send you a new one."
      />
      <Link to="/forgot-password" className={buttonVariants({ className: 'w-full' })}>
        Send a new link
      </Link>
    </div>
  );
}

export function Component() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const form = useForm({
    resolver: zodResolver(ResetFormSchema),
    defaultValues: { password: '', confirmPassword: '' },
    mode: 'onTouched',
  });
  const { errors } = form.formState;
  const password = useWatch({ control: form.control, name: 'password' });
  const mutation = useMutation({ mutationFn: resetPassword, meta: { suppressErrorToast: true } });

  if (!token || (isApiError(mutation.error) && EXPIRED_CODES.has(mutation.error.code))) {
    return <ExpiredLink />;
  }

  if (mutation.isSuccess) {
    return (
      <div className="text-center">
        <CircleCheck aria-hidden className="mx-auto mb-4 size-10 text-success" />
        <AuthHeading
          title="Password updated"
          description="You've been signed out everywhere. Log in with your new password."
        />
        <Link to="/login" className={buttonVariants({ className: 'w-full' })}>
          Log in
        </Link>
      </div>
    );
  }

  return (
    <>
      <AuthHeading title="Choose a new password" />
      <form
        noValidate
        className="space-y-2"
        onSubmit={(event) =>
          void form.handleSubmit((values) => mutation.mutate({ token, password: values.password }))(
            event,
          )
        }
      >
        {mutation.error && (
          <FormAlert>
            {isApiError(mutation.error)
              ? mutation.error.message
              : 'Something went wrong. Please try again.'}
          </FormAlert>
        )}
        <FormField
          id="password"
          label="New password"
          error={errors.password}
          hint={<PasswordStrengthHint id="password-strength" password={password} />}
        >
          <PasswordInput
            autoComplete="new-password"
            {...fieldAria('password', errors.password, 'password-strength')}
            {...form.register('password')}
          />
        </FormField>
        <FormField id="confirmPassword" label="Confirm new password" error={errors.confirmPassword}>
          <PasswordInput
            autoComplete="new-password"
            {...fieldAria('confirmPassword', errors.confirmPassword)}
            {...form.register('confirmPassword')}
          />
        </FormField>
        <SubmitButton className="w-full" pending={mutation.isPending}>
          Update password
        </SubmitButton>
      </form>
    </>
  );
}
