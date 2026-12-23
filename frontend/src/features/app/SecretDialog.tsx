import { type ProjectSecret, SECRET_NAME_RE, SECRET_SHARED_ERROR } from '@repo/shared/app';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { HelpTip } from '@/components/common/HelpTip';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatRelativeTime } from '@/features/agent/format-time';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { queryKeys } from '@/lib/api/query-keys';
import { saveSecret, secretsKey } from './api';

interface SecretDialogProps {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Editing this one (its value stays unless a new one is typed); null adds a new secret. */
  secret: ProjectSecret | null;
  /** A new secret's name, when it's known (a step on the Supabase page asks for it). */
  name?: string;
  groups: string[];
  /** Prefilled group for a new secret (the group whose "Add" was pressed). */
  group?: string;
  /** Editing: offers Delete beside Save (the caller confirms it). */
  onDelete?: () => void;
}

const sharedWithAnother = (error: unknown) =>
  isApiError(error) && error.code === SECRET_SHARED_ERROR;

/** "just now", "5m ago" or "on Nov 3", to follow "Updated". */
function updatedWhen(iso: string): string {
  const when = formatRelativeTime(iso);
  return when === 'Just now' ? 'just now' : when.endsWith('ago') ? when : `on ${when}`;
}

/** APP-INTENT-PLAN AD16: add or change an owner's own secret. Values go in, never come back out. */
/** Keeps browsers' and password managers' saved logins out of these fields. */
const NO_AUTOFILL = {
  autoComplete: 'off',
  'data-1p-ignore': true,
  'data-lpignore': 'true',
  'data-bwignore': true,
  'data-form-type': 'other',
} as const;

export function SecretDialog({
  projectId,
  open,
  onOpenChange,
  secret,
  name: askedName,
  groups,
  group,
  onDelete,
}: SecretDialogProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(secret?.name ?? askedName ?? '');
  const [value, setValue] = useState('');
  const [shown, setShown] = useState(false);
  const [groupName, setGroupName] = useState(secret?.group ?? group ?? '');
  const [description, setDescription] = useState(secret?.description ?? '');
  // The group and note are extras: folded away unless this secret already has them.
  const [more, setMore] = useState(
    Boolean(secret?.description) || Boolean(secret?.group && secret.group !== 'Other'),
  );
  const editing = secret !== null;
  // The dialog focuses its first focusable thing on open, which is now the name's question mark (its tip would pop
  // open). Focus the first field instead: the name when adding, the value when editing.
  const focused = useRef(false);
  const focusFirstField = (fields: HTMLDivElement | null) => {
    if (!fields || focused.current) return;
    focused.current = true;
    fields.querySelector<HTMLElement>('input:not([disabled])')?.focus();
  };
  const nameOk = SECRET_NAME_RE.test(name);

  const save = useMutation({
    mutationFn: (replaceShared: boolean) =>
      saveSecret(projectId, name, {
        ...(value ? { value } : {}),
        group: groupName.trim() || 'Other',
        description: description.trim() || null,
        ...(replaceShared ? { replaceShared } : {}),
      }),
    meta: { suppressErrorToast: true },
    onSuccess: ({ backend }) => {
      void queryClient.invalidateQueries({ queryKey: secretsKey(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.backend(projectId) });
      toast(
        `${name} ${editing ? 'updated' : 'saved'}${backend === 'sent' ? ' and sent to your Supabase' : ''}`,
      );
      onOpenChange(false);
    },
    onError: (error) =>
      // EB4.5: the same name on a Supabase project two of the owner's projects share: asked below.
      !sharedWithAnother(error) &&
      toast.error(isApiError(error) ? error.message : "That secret didn't save. Please try again."),
  });

  const shared = sharedWithAnother(save.error);

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${secret.name}` : 'Add a secret'}
      description={
        editing
          ? `Updated ${updatedWhen(secret.updatedAt)}. Stored encrypted; the AI never sees it.`
          : 'Stored encrypted. The AI never sees it.'
      }
      footer={
        <>
          {editing && onDelete && (
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive sm:mr-auto"
              onClick={onDelete}
            >
              Delete
            </Button>
          )}
          <Button
            type="button"
            disabled={!nameOk || (!editing && !value) || save.isPending}
            onClick={() => save.mutate(shared)}
          >
            {save.isPending ? 'Saving…' : shared ? 'Replace it' : 'Save'}
          </Button>
        </>
      }
    >
      {/* Password managers skip these fields (they are API keys, not logins): no saved email or password lands in
          them. The value is masked with dots instead of being a password field, which browsers always autofill. */}
      <div ref={focusFirstField} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="secret-name" className="text-[13px]">
              Name
            </Label>
            <HelpTip label="Name">
              Capitals, digits and _, like MAILCHIMP_API_KEY. The site refers to it by this name.
            </HelpTip>
          </div>
          <Input
            id="secret-name"
            name="secret-name"
            value={name}
            disabled={editing}
            placeholder="MAILCHIMP_API_KEY"
            {...NO_AUTOFILL}
            className="font-mono text-[13px]"
            onChange={(event) =>
              setName(event.target.value.toUpperCase().replaceAll(/[^A-Z0-9_]/g, '_'))
            }
          />
          {name && !nameOk && (
            <p className="text-xs text-destructive">Start with a letter; capitals, digits and _.</p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="secret-value" className="text-[13px]">
            Value
          </Label>
          <div className="relative">
            <Input
              id="secret-value"
              name="secret-value"
              type="text"
              value={value}
              {...NO_AUTOFILL}
              placeholder={editing ? 'Leave empty to keep it' : 'Paste the key'}
              className={cn(
                'pr-9 font-mono text-[13px]',
                !shown && value && '[-webkit-text-security:disc]',
              )}
              onChange={(event) => setValue(event.target.value)}
            />
            <button
              type="button"
              aria-label={shown ? 'Hide value' : 'Show value'}
              onClick={() => setShown((current) => !current)}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>
        {shared && (
          <p
            role="alert"
            className="animate-rise text-[13px] text-pretty motion-reduce:animate-none"
          >
            {save.error?.message}
          </p>
        )}
        {more ? (
          <div className="flex flex-col gap-4 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="secret-group" className="text-[13px]">
                Group
              </Label>
              <Input
                id="secret-group"
                list="secret-groups"
                value={groupName}
                placeholder="Mailchimp"
                maxLength={40}
                {...NO_AUTOFILL}
                className="text-[13px]"
                onChange={(event) => setGroupName(event.target.value)}
              />
              <datalist id="secret-groups">
                {groups.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </datalist>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="secret-description" className="text-[13px]">
                Note
              </Label>
              <Input
                id="secret-description"
                value={description}
                maxLength={200}
                placeholder="What it's for"
                {...NO_AUTOFILL}
                className="text-[13px]"
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setMore(true)}
            className="flex w-fit items-center gap-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <Plus aria-hidden className="size-3.5" /> Add a group or note
          </button>
        )}
      </div>
    </ResponsiveDialog>
  );
}
