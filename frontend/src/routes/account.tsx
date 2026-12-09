import { ConnectedAppsSection } from '@/features/mcp/ConnectedAppsSection';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AUTH_ERROR_CODES,
  ChangePasswordRequestSchema,
  DeleteAccountRequestSchema,
  GOOGLE_SIGN_IN_ERRORS,
  type GoogleSignInError,
  UpdateProfileRequestSchema,
} from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { toast } from '@/lib/toast';
import { FormAlert } from '@/components/common/FormAlert';
import { fieldAria, FormField } from '@/components/common/FormField';
import { SubmitButton } from '@/components/common/SubmitButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SettingsHeader, SettingsSection } from '@/components/common/SettingsSection';
import { AlertsSection } from '@/features/alerts/PhoneAlerts';
import {
  changePassword,
  disconnectGoogle,
  exportAccountData,
  requestPasswordReset,
  signInMethodsQuery,
  startGoogleReauth,
} from '@/features/auth/api';
import { useGoogleSignIn } from '@/features/auth/components/GoogleSignIn';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import {
  useCurrentUser,
  useDeleteAccount,
  useLogoutAll,
  useUpdateProfile,
} from '@/features/auth/hooks';
import { isApiError } from '@/lib/api/errors';

function ProfileSection() {
  const user = useCurrentUser();
  const update = useUpdateProfile();
  const form = useForm({
    resolver: zodResolver(UpdateProfileRequestSchema),
    values: { name: user?.name ?? '' },
  });

  return (
    <SettingsSection title="Profile" description="Your name, and the email you sign in with.">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            update.mutate({ name: values.name || null }, { onSuccess: () => toast('Saved') });
          })(event)
        }
      >
        <FormField id="name" label="Name" error={form.formState.errors.name}>
          <Input {...fieldAria('name', form.formState.errors.name)} {...form.register('name')} />
        </FormField>
        <FormField id="email" label="Email">
          <Input id="email" value={user?.email ?? ''} readOnly disabled />
          {user && (
            <p className="text-xs text-muted-foreground">
              {user.emailVerifiedAt ? 'Verified' : 'Not verified yet'}
            </p>
          )}
        </FormField>
        <SubmitButton
          pending={update.isPending}
          disabled={!form.formState.isDirty}
          className="self-start"
        >
          Save
        </SubmitButton>
      </form>
    </SettingsSection>
  );
}

/** ANALYTICS-SEO-PLAN AS8.5: password and Google; a Google-only account sets a password by email. */
function SignInMethodsSection() {
  const user = useCurrentUser();
  const googleSignIn = useGoogleSignIn();
  const queryClient = useQueryClient();
  const methods = useQuery(signInMethodsQuery());
  const setPassword = useMutation({
    mutationFn: () => requestPasswordReset({ email: user!.email }),
    onSuccess: () => toast(`We emailed ${user!.email} a link to set your password.`),
  });
  const disconnect = useMutation({
    mutationFn: disconnectGoogle,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: signInMethodsQuery().queryKey });
      toast('Google sign-in removed. Sign in with your email and password from now on.');
    },
  });
  if (!methods.data || (!methods.data.google && !googleSignIn)) {
    return null;
  }
  const { password, google } = methods.data;
  return (
    <SettingsSection
      title="Sign-in methods"
      description="The ways you can sign in to your account."
    >
      <div className="flex flex-col divide-y divide-border text-sm">
        <div className="flex items-center justify-between gap-4 py-2.5">
          <div>
            <p className="font-medium">Password</p>
            <p className="text-muted-foreground">{password ? 'Set' : 'Not set yet'}</p>
          </div>
          {!password && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={setPassword.isPending || setPassword.isSuccess}
              onClick={() => setPassword.mutate()}
            >
              {setPassword.isSuccess ? 'Email sent' : 'Email me a link to set one'}
            </Button>
          )}
        </div>
        <div className="flex items-center justify-between gap-4 py-2.5">
          <div>
            <p className="font-medium">Google</p>
            <p className="text-muted-foreground">{google ? google.email : 'Not connected'}</p>
          </div>
          {google && password && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate()}
            >
              Disconnect
            </Button>
          )}
        </div>
      </div>
      {!google && (
        <p className="text-xs text-muted-foreground">
          Use Continue with Google when you log in with Google and this email, and it’s linked by
          itself.
        </p>
      )}
    </SettingsSection>
  );
}

function ChangePasswordSection() {
  const form = useForm({
    resolver: zodResolver(ChangePasswordRequestSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const mutation = useMutation({
    mutationFn: changePassword,
    meta: { suppressErrorToast: true },
    onSuccess: () => {
      form.reset();
      toast('Password changed. Other devices have been signed out.');
    },
    onError: (error) => {
      if (isApiError(error) && error.code === AUTH_ERROR_CODES.INCORRECT_PASSWORD) {
        form.setError('currentPassword', { type: 'server', message: error.message });
      }
    },
  });

  const serverError =
    mutation.error && form.formState.errors.currentPassword?.type !== 'server'
      ? isApiError(mutation.error)
        ? mutation.error.message
        : 'Something went wrong. Please try again.'
      : null;

  return (
    <SettingsSection
      title="Password"
      description="Changing it signs you out on your other devices."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => mutation.mutate(values))(event)}
      >
        {serverError && <FormAlert>{serverError}</FormAlert>}
        <FormField
          id="currentPassword"
          label="Current password"
          error={form.formState.errors.currentPassword}
        >
          <PasswordInput
            {...fieldAria('currentPassword', form.formState.errors.currentPassword)}
            {...form.register('currentPassword')}
          />
        </FormField>
        <FormField id="newPassword" label="New password" error={form.formState.errors.newPassword}>
          <PasswordInput
            {...fieldAria('newPassword', form.formState.errors.newPassword)}
            {...form.register('newPassword')}
          />
        </FormField>
        <SubmitButton pending={mutation.isPending} className="self-start">
          Change password
        </SubmitButton>
      </form>
    </SettingsSection>
  );
}

function SessionsSection() {
  const logoutAll = useLogoutAll();
  return (
    <SettingsSection title="Sessions" description="Sign out of every device, including this one.">
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={logoutAll.isPending}
        onClick={() => {
          if (confirm('Log out everywhere? You will need to sign in again.')) {
            logoutAll.mutate();
          }
        }}
      >
        Log out everywhere
      </Button>
    </SettingsSection>
  );
}

function DataExportSection() {
  const [isDownloading, setIsDownloading] = useState(false);

  return (
    <SettingsSection
      title="Your data"
      description="Download a copy of your account, sites, chat history and leads."
    >
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={isDownloading}
        onClick={() => {
          setIsDownloading(true);
          void (async () => {
            try {
              const data = await exportAccountData();
              const blob = new Blob([JSON.stringify(data, null, 2)], {
                type: 'application/json',
              });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `orngpages-export-${new Date().toISOString().slice(0, 10)}.json`;
              link.click();
              URL.revokeObjectURL(url);
            } catch {
              toast("Couldn't prepare your export. Try again.");
            } finally {
              setIsDownloading(false);
            }
          })();
        }}
      >
        {isDownloading ? 'Preparing…' : 'Download my data'}
      </Button>
    </SettingsSection>
  );
}

function DangerZoneSection() {
  const user = useCurrentUser();
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const deleteAccount = useDeleteAccount();
  // AS8.5: an account without a password confirms with a fresh Google sign-in instead.
  const withGoogle = user?.hasPassword === false;
  const confirmedWithGoogle = withGoogle && params.get('delete') === '1';
  const reauth = useMutation({
    mutationFn: startGoogleReauth,
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const errorMessage =
    deleteAccount.error && isApiError(deleteAccount.error) ? deleteAccount.error.message : null;

  return (
    <SettingsSection
      danger
      title="Delete account"
      description="Your project goes offline, leads are deleted and your subscription is canceled immediately. This can't be undone."
    >
      {errorMessage && <FormAlert>{errorMessage}</FormAlert>}
      {withGoogle && params.get('google') && (
        <FormAlert>
          {GOOGLE_SIGN_IN_ERRORS[params.get('google') as GoogleSignInError] ??
            GOOGLE_SIGN_IN_ERRORS.failed}
        </FormAlert>
      )}
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (withGoogle) {
            if (confirmedWithGoogle && confirm === 'DELETE') {
              deleteAccount.mutate({ confirm, googleReauth: true });
            }
            return;
          }
          const parsed = DeleteAccountRequestSchema.safeParse({ password, confirm });
          if (parsed.success) {
            deleteAccount.mutate(parsed.data);
          }
        }}
      >
        {withGoogle ? (
          confirmedWithGoogle ? (
            <p className="text-sm text-muted-foreground">
              Confirmed with Google. Type DELETE to finish.
            </p>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={reauth.isPending}
              onClick={() => reauth.mutate()}
            >
              Confirm with Google
            </Button>
          )
        ) : (
          <FormField id="delete-password" label="Password">
            <PasswordInput
              id="delete-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </FormField>
        )}
        <FormField id="delete-confirm" label={'Type "DELETE" to confirm'}>
          <Input
            id="delete-confirm"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </FormField>
        <SubmitButton
          pending={deleteAccount.isPending}
          disabled={(withGoogle ? !confirmedWithGoogle : !password) || confirm !== 'DELETE'}
          variant="destructive"
          className="self-start"
        >
          Delete my account
        </SubmitButton>
      </form>
    </SettingsSection>
  );
}

export function Component() {
  const user = useCurrentUser();
  return (
    <div className="mx-auto w-full max-w-4xl">
      <SettingsHeader title="Account" description="Your profile, alerts and sign-in." />
      <ProfileSection />
      <AlertsSection />
      <SignInMethodsSection />
      {user?.hasPassword !== false && <ChangePasswordSection />}
      <SessionsSection />
      <ConnectedAppsSection />
      <DataExportSection />
      <DangerZoneSection />
    </div>
  );
}
