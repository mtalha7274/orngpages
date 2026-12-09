import { zodResolver } from '@hookform/resolvers/zod';
import { ForgotPasswordRequestSchema } from '@repo/shared';
import { useMutation } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { FormAlert } from '@/components/common/FormAlert';
import { fieldAria, FormField } from '@/components/common/FormField';
import { SubmitButton } from '@/components/common/SubmitButton';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requestPasswordReset } from '@/features/auth/api';
import { AuthHeading } from '@/features/auth/components/AuthHeading';
import { isApiError } from '@/lib/api/errors';

export function Component() {
  const form = useForm({
    resolver: zodResolver(ForgotPasswordRequestSchema),
    defaultValues: { email: '' },
    mode: 'onTouched',
  });
  const { errors } = form.formState;
  const mutation = useMutation({
    mutationFn: requestPasswordReset,
    meta: { suppressErrorToast: true },
  });

  if (mutation.isSuccess) {
    return (
      <div className="text-center">
        <MailCheck aria-hidden className="mx-auto mb-4 size-10 text-primary" />
        <AuthHeading
          title="Check your email"
          description={
            <>
              If an account exists for <strong>{mutation.variables.email}</strong>, we've emailed a
              link to reset your password. It expires in 1 hour.
            </>
          }
        />
        <Link to="/login" className={buttonVariants({ variant: 'outline', className: 'w-full' })}>
          Back to log in
        </Link>
      </div>
    );
  }

  return (
    <>
      <AuthHeading
        title="Reset your password"
        description="Enter your email and we'll send you a link."
      />
      <form
        noValidate
        className="space-y-2"
        onSubmit={(event) => void form.handleSubmit((values) => mutation.mutate(values))(event)}
      >
        {mutation.error && (
          <FormAlert>
            {isApiError(mutation.error)
              ? mutation.error.message
              : 'Something went wrong. Please try again.'}
          </FormAlert>
        )}
        <FormField id="email" label="Email" error={errors.email}>
          <Input
            type="email"
            autoComplete="email"
            inputMode="email"
            {...fieldAria('email', errors.email)}
            {...form.register('email')}
          />
        </FormField>
        <SubmitButton className="w-full" pending={mutation.isPending}>
          Send reset link
        </SubmitButton>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Remembered it?{' '}
        <Link to="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          Log in
        </Link>
      </p>
    </>
  );
}
