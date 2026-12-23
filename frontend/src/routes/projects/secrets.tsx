import { MANAGED_SECRET_GROUP, SECRET_NAME_RE, type ProjectSecret } from '@repo/shared/app';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { HelpTip } from '@/components/common/HelpTip';
import { InlineError } from '@/components/common/InlineError';
import { SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { deleteSecret, secretsKey, secretsQuery } from '@/features/app/api';
import { SecretDialog } from '@/features/app/SecretDialog';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { useProject } from '@/features/projects/use-project';
import { toast } from '@/lib/toast';

/** The dialog's state: closed, adding, or editing one secret. */
type Editing = { secret: ProjectSecret | null } | null;

/** Past this many secrets, a search box shows above them. */
const SEARCH_FROM = 8;

/**
 * Cloud → Secrets (APP-INTENT-PLAN AD16): keys the project uses to talk to other services, as rows in groups. The
 * owner adds their own; the AI can ask for one with a secure card in the chat, but never reads a value. Stripe's keys
 * are kept by its connection, one click deeper (the way the Database opens a table).
 */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('secrets')) {
    return <CapabilityOff capability="secrets" />;
  }
  return <SecretsView />;
}

function SecretsView() {
  const project = useProject();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const secrets = useQuery(secretsQuery(project.id));
  const [editing, setEditing] = useState<Editing>(null);
  // EXTERNAL-BACKEND-PLAN EB4: a step on the Supabase page opens the dialog on the key it asks for.
  const asked = searchParams.get('add');
  const adding = asked && SECRET_NAME_RE.test(asked) ? asked : null;
  const doneAdding = () =>
    setSearchParams(
      (now) => {
        now.delete('add');
        return now;
      },
      { replace: true },
    );
  const [removing, setRemoving] = useState<ProjectSecret | null>(null);
  // STORE-REMOVAL-PLAN SX2: card payments went with the store; keys a Stripe connection left still show here.
  const [view, setView] = useState<'secrets' | 'connections'>(
    searchParams.has('stripe') ? 'connections' : 'secrets',
  );
  const [search, setSearch] = useState('');
  const own = secrets.data?.filter((secret) => !secret.managed) ?? [];
  const managed = secrets.data?.filter((secret) => secret.managed) ?? [];
  const groups = [...new Set(own.map((secret) => secret.group))].toSorted((a, b) =>
    a.localeCompare(b),
  );
  const hasConnections = managed.length > 0;
  const activeView = hasConnections ? view : 'secrets';

  const remove = useMutation({
    mutationFn: (name: string) => deleteSecret(project.id, name),
    onSuccess: (_result, name) => {
      void queryClient.invalidateQueries({ queryKey: secretsKey(project.id) });
      toast(`${name} deleted`);
      setRemoving(null);
    },
    onError: () => toast.error("That secret wasn't deleted. Please try again."),
  });

  if (secrets.isPending) {
    return <FullPageSpinner />;
  }
  if (secrets.isError) {
    return (
      <InlineError message="Your secrets didn't load." onRetry={() => void secrets.refetch()} />
    );
  }

  const dialogs = (
    <>
      {editing && (
        <SecretDialog
          // A fresh form each time it opens.
          key={editing.secret?.name ?? 'new'}
          projectId={project.id}
          open
          onOpenChange={(next) => !next && setEditing(null)}
          secret={editing.secret}
          groups={groups}
          onDelete={() => {
            setRemoving(editing.secret);
            setEditing(null);
          }}
        />
      )}
      {adding && !editing && (
        <SecretDialog
          key={`add-${adding}`}
          projectId={project.id}
          open
          onOpenChange={(next) => !next && doneAdding()}
          secret={own.find((secret) => secret.name === adding) ?? null}
          name={adding}
          groups={groups}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={`Delete ${removing?.name ?? 'this secret'}?`}
        description="Anything in your project that uses it stops working until you add it again."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (removing) {
            await remove.mutateAsync(removing.name);
          }
        }}
      />
    </>
  );

  // Stripe, opened from the list: its connection and the keys it keeps.
  if (activeView === 'connections') {
    return (
      <div className="@container flex min-w-0 animate-rise flex-col">
        <PageHeader
          back={
            <button
              type="button"
              onClick={() => setView('secrets')}
              className="-ml-1 flex w-fit items-center gap-0.5 rounded-md text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <ChevronLeft aria-hidden className="size-4" /> Secrets
            </button>
          }
          title={MANAGED_SECRET_GROUP}
          help="Keys kept from your Stripe connection. Card payments aren't offered any more."
        />
        {managed.length > 0 && (
          <SettingsGroup id="stripe-keys" title="Stored keys">
            {managed.map((secret) => (
              <div
                key={secret.name}
                className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
              >
                <span className="font-medium">{secret.label}</span>
                <span className="font-mono text-xs text-muted-foreground">{secret.hint}</span>
              </div>
            ))}
          </SettingsGroup>
        )}
        {dialogs}
      </div>
    );
  }

  const query = search.trim().toLowerCase();
  const filtered = own.filter((secret) =>
    `${secret.name} ${secret.group} ${secret.description ?? ''}`.toLowerCase().includes(query),
  );
  const shownGroups = groups.filter((group) => filtered.some((secret) => secret.group === group));

  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      <PageHeader
        title="Secrets"
        help="Keys your site uses to talk to other services, like Mailchimp. Stored encrypted, and the AI never sees them."
        actions={
          <Button type="button" size="sm" onClick={() => setEditing({ secret: null })}>
            <Plus aria-hidden /> Add secret
          </Button>
        }
      />
      {own.length > SEARCH_FROM && (
        <div className="px-5 pt-5 @lg:px-8">
          <label className="flex h-8 w-full max-w-64 items-center gap-1.5 rounded-lg border border-separator bg-card px-2.5 focus-within:border-ring">
            <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="search"
              aria-label="Search secrets"
              placeholder="Search secrets…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full min-w-0 bg-transparent text-[13px] outline-none"
            />
          </label>
        </div>
      )}
      {shownGroups.length === 0 ? (
        <PanelEmpty
          capability="secrets"
          title={own.length ? 'No secrets match' : 'No secrets yet'}
        />
      ) : (
        shownGroups.map((group) => (
          <SettingsGroup key={group} id={`secrets-${slug(group)}`} title={group}>
            {filtered
              .filter((secret) => secret.group === group)
              .map((secret) => (
                <SecretRow
                  key={secret.name}
                  secret={secret}
                  onOpen={() => setEditing({ secret })}
                />
              ))}
          </SettingsGroup>
        ))
      )}
      {hasConnections && (
        <SettingsGroup id="connections" title="Connections">
          <button
            type="button"
            onClick={() => setView('connections')}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors outline-none hover:bg-foreground/[0.025] focus-visible:bg-foreground/[0.04]"
          >
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
              {MANAGED_SECRET_GROUP}
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/70" />
          </button>
        </SettingsGroup>
      )}
      {dialogs}
    </div>
  );
}

/** One secret: its name and the last few characters of its value; a click opens it to change or delete. */
function SecretRow({ secret, onOpen }: { secret: ProjectSecret; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Edit ${secret.name}`}
      title={secret.description ?? undefined}
      onClick={onOpen}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors outline-none hover:bg-foreground/[0.025] focus-visible:bg-foreground/[0.04]"
    >
      <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">{secret.name}</span>
      <span className="shrink-0 font-mono text-xs text-muted-foreground">{secret.hint}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/70" />
    </button>
  );
}

const slug = (value: string) => value.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');

/** The page's title with its question mark, and its controls on the right (the way back above it). */
function PageHeader({
  back,
  title,
  help,
  actions,
}: {
  back?: ReactNode;
  title: string;
  help: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 px-9 pt-5 @lg:px-12">
      <div className="flex min-w-0 flex-col gap-1">
        {back}
        <div className="flex min-w-0 items-center gap-1.5">
          <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
          <HelpTip label={title}>{help}</HelpTip>
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
