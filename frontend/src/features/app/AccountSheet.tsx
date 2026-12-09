import type { AppUser } from '@repo/shared/app';
import { useMutation } from '@tanstack/react-query';
import { LogOut, Trash2 } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { HelpTip } from '@/components/common/HelpTip';
import { SideSheet } from '@/components/common/SideSheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiRequest } from '@/lib/api/http';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import type { DataEnv } from './api';

const usersPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/app/users`;
const errorText = (error: unknown, fallback: string) =>
  isApiError(error) ? error.message : fallback;

interface AccountSheetProps {
  projectId: string;
  /** null: a new account (for "Only people you add can sign in"). */
  user: AppUser | null;
  env: DataEnv;
  /** The roles `app/auth.json` declares, and the one new accounts get. */
  roles: string[];
  defaultRole: string;
  onSaved: () => void;
  onOpenChange: (open: boolean) => void;
}

/** Cloud → Users: one account's email and role, plus signing it out everywhere and removing it. */
export function AccountSheet({
  projectId,
  user,
  env,
  roles,
  defaultRole,
  onSaved,
  onOpenChange,
}: AccountSheetProps) {
  const [email, setEmail] = useState(user?.email ?? '');
  const [role, setRole] = useState(user?.role ?? defaultRole);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const emailId = useId();
  const roleId = useId();
  // The sheet focuses its first focusable thing on open, which would be the question mark above the email (its tip
  // would pop open). Focus the email itself as it mounts, before the sheet looks.
  const focused = useRef(false);
  const focusEmail = (input: HTMLInputElement | null) => {
    if (!input || focused.current) return;
    focused.current = true;
    input.focus();
  };

  const save = useMutation({
    mutationFn: () => {
      const trimmed = email.trim().toLowerCase();
      if (!user) {
        return apiRequest<AppUser>(usersPath(projectId), {
          method: 'POST',
          body: { email: trimmed, role, env },
        });
      }
      return apiRequest<AppUser>(`${usersPath(projectId)}/${user.id}`, {
        method: 'PATCH',
        body: {
          env,
          ...(trimmed !== user.email ? { email: trimmed } : {}),
          ...(role !== user.role ? { role } : {}),
        },
      });
    },
    onSuccess: () => {
      onSaved();
      onOpenChange(false);
      toast(user ? 'Account saved' : 'Account added');
    },
    onError: (error) => setProblem(errorText(error, "That didn't save. Try again.")),
  });

  const signOut = useMutation({
    mutationFn: () =>
      apiRequest(`${usersPath(projectId)}/${user!.id}/sessions?env=${env}`, { method: 'DELETE' }),
    onSuccess: () => toast('Signed out on every device'),
    onError: (error) => toast.error(errorText(error, "That didn't work. Try again.")),
  });

  const remove = async () => {
    try {
      await apiRequest(`${usersPath(projectId)}/${user!.id}?env=${env}`, { method: 'DELETE' });
    } catch (error) {
      toast.error(errorText(error, "The account wasn't removed. Try again."));
      throw error;
    }
    onSaved();
    onOpenChange(false);
    toast('Account removed');
  };

  const unchanged =
    user !== null && email.trim().toLowerCase() === user.email && role === user.role;

  return (
    <>
      <SideSheet
        open
        onOpenChange={onOpenChange}
        title={user ? 'Edit account' : 'Add account'}
        // Only the preview needs saying: its accounts are test accounts.
        description={env === 'preview' ? 'Preview test account' : undefined}
        footer={
          <>
            <Button
              type="submit"
              form="account-form"
              disabled={save.isPending || unchanged || email.trim() === ''}
            >
              {save.isPending ? 'Saving…' : user ? 'Save' : 'Add'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {user && (
              <Button
                type="button"
                variant="ghost"
                className="ml-auto text-destructive hover:text-destructive"
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 aria-hidden /> Remove
              </Button>
            )}
          </>
        }
      >
        <form
          id="account-form"
          className="flex flex-col gap-5 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            setProblem(null);
            save.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5">
              <label htmlFor={emailId} className="text-sm font-medium">
                Email
              </label>
              <HelpTip label="Email">
                {user
                  ? 'A new email signs them out. They sign in again with the new address.'
                  : 'They get a sign-in link at this address the first time they sign in.'}
              </HelpTip>
            </span>
            <Input
              id={emailId}
              ref={focusEmail}
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={roleId} className="text-sm font-medium">
              Role
            </label>
            <select
              id={roleId}
              value={role}
              onChange={(event) => setRole(event.target.value)}
              className="h-9 rounded-md border bg-transparent px-3 text-sm capitalize"
            >
              {(roles.includes(role) ? roles : [role, ...roles]).map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          {problem && <p className="text-xs text-destructive">{problem}</p>}
          {user && (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={signOut.isPending}
                onClick={() => signOut.mutate()}
              >
                <LogOut aria-hidden /> Sign out everywhere
              </Button>
            </div>
          )}
        </form>
      </SideSheet>
      {user && (
        <ConfirmDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title="Remove this account?"
          description={`${user.email} is signed out, and the rows and files they added are deleted. This can't be undone.`}
          confirmLabel="Remove account"
          destructive
          onConfirm={remove}
        />
      )}
    </>
  );
}
