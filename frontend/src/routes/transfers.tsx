import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { Button, buttonVariants } from '@/components/ui/button';
import { useAuthStore } from '@/features/auth/auth-store';
import { useLogout } from '@/features/auth/hooks';
import { acceptTransfer, invitationQuery } from '@/features/projects/settings-api';
import { queryKeys } from '@/lib/api/query-keys';
import { isApiError } from '@/lib/api/errors';

export function Component() {
  const { token = '' } = useParams();
  const status = useAuthStore((state) => state.status);
  const client = useQueryClient();
  const navigate = useNavigate();
  const logout = useLogout();
  const next = `/transfers/${encodeURIComponent(token)}`;
  const login = `/login?next=${encodeURIComponent(next)}`;
  const query = useQuery({ ...invitationQuery(token), enabled: status === 'authenticated' });
  // TEAMS-PLAN TM6 (§8): the sender asked to stay on as a developer; the recipient can untick it.
  const [keepSender, setKeepSender] = useState(true);
  const accept = useMutation({
    mutationFn: () => acceptTransfer(token, query.data?.keepSender ? keepSender : undefined),
    meta: { suppressErrorToast: true },
    onSuccess: async ({ projectId }) => {
      client.removeQueries({ queryKey: ['transfer-invitation', token] });
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.projects(), exact: true }),
        client.invalidateQueries({ queryKey: queryKeys.projectOverview() }),
      ]);
      void navigate(`/projects/${projectId}/settings`);
    },
  });
  const switchAccount = () =>
    logout.mutate(undefined, {
      onSettled: () => {
        void navigate(login, { replace: true });
      },
    });
  if (status === 'loading' || (status === 'authenticated' && query.isPending))
    return <FullPageSpinner />;
  if (status !== 'authenticated')
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Project invitation</h1>
        <p>
          Sign in or create an account with the email address that received this invitation. You can
          review the project before accepting.
        </p>
        <Link to={login} className={buttonVariants()}>
          Log in
        </Link>
        <Link
          to={`/signup?next=${encodeURIComponent(next)}`}
          className={buttonVariants({ variant: 'outline' })}
        >
          Create an account
        </Link>
      </div>
    );
  if (query.isError)
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
        <p role="alert">
          {isApiError(query.error) && query.error.status === 410
            ? query.error.message
            : 'This invitation may belong to another account, or it may no longer be available. Sign in with the verified email address that received it.'}
        </p>
        <Button variant="outline" disabled={logout.isPending} onClick={switchAccount}>
          Switch account
        </Button>
        <Button variant="ghost" onClick={() => void query.refetch()}>
          Try again
        </Button>
        <Link to="/projects" className="text-sm underline">
          Your projects
        </Link>
      </div>
    );
  const invitation = query.data!;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Accept project ownership</h1>
      <p>
        <strong>{invitation.senderName || invitation.senderEmail}</strong> invited you to own{' '}
        <strong>{invitation.projectName}</strong>.
      </p>
      <p className="text-sm text-muted-foreground">
        Sent to {invitation.recipientEmail}. Expires{' '}
        {new Date(invitation.expiresAt).toLocaleString()}.
      </p>
      <p className="text-sm leading-relaxed">
        Files, database records, chats, build history, domains, secrets and payment connections
        transfer to you. The current owner loses access
        {invitation.keepSender ? ', unless you keep them on the team below' : ''}. Their credits and
        subscription stay with their account.
      </p>
      {invitation.published && (
        <p className="rounded-lg bg-muted p-3 text-sm">
          This project is live. Your plan needs capacity for an additional live project before you
          can accept.
        </p>
      )}
      {invitation.keepSender && (
        <label className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
          <input
            type="checkbox"
            checked={keepSender}
            onChange={(event) => setKeepSender(event.target.checked)}
            className="mt-0.5 size-4 accent-primary"
          />
          <span>
            Keep {invitation.senderName || invitation.senderEmail} on the team as a developer. They
            can keep working on the site; you pay for their AI work and can remove them any time.
          </span>
        </label>
      )}
      <p className="text-sm text-muted-foreground">
        After accepting, review the project’s contact details and connected services.
      </p>
      {accept.isError && (
        <div role="alert" className="text-sm text-destructive">
          {isApiError(accept.error)
            ? accept.error.message
            : 'The transfer did not complete. Please try again.'}
          {isApiError(accept.error) && accept.error.code === 'TRANSFER_NEEDS_PLAN' && (
            <Link to="/billing" className="mt-2 block underline">
              Manage your plan
            </Link>
          )}
        </div>
      )}
      <Button disabled={accept.isPending} onClick={() => accept.mutate()}>
        {accept.isPending ? 'Transferring…' : 'Accept ownership'}
      </Button>
      <Button
        variant="ghost"
        disabled={accept.isPending || logout.isPending}
        onClick={switchAccount}
      >
        Switch account
      </Button>
    </div>
  );
}
