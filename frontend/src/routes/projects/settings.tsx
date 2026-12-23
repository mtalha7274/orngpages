import {
  CreateProjectTransferSchema,
  RenameProjectRequestSchema,
  type Project,
  type ProjectTransfer,
} from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { FormField, fieldAria } from '@/components/common/FormField';
import { InlineError } from '@/components/common/InlineError';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { StatusPill } from '@/components/common/StatusPill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { renameProject } from '@/features/projects/api';
import {
  cancelTransfer,
  resendTransfer,
  sendTransfer,
  settingsKey,
  settingsQuery,
} from '@/features/projects/settings-api';
import { useProject } from '@/features/projects/use-project';
import { SITE_STATUS_LABEL, SITE_STATUS_TONE, siteStatus } from '@/features/projects/site-status';
import { ChangeAddressDialog } from '@/features/publish/ChangeAddressDialog';
import { TakeOffline } from '@/features/publish/TakeOffline';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { env } from '@/lib/env';
import { toast } from '@/lib/toast';
import { SETTINGS_PILL_FIELD, SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { DomainConnection } from './domain';
import { DataExportSettings } from '@/features/data-export/DataExportSettings';
import { DataHomeSettings } from '@/features/data-link/DataHomeSettings';
import { githubStateQuery } from '@/features/github/api';
import { GitHubPanel } from '@/features/github/GitHubPanel';
import { SiteIconRow } from '@/features/site-icon/SiteIconRow';
import { cn } from '@/lib/utils';
import { can } from '@/features/projects/access';
import { edition } from '@/edition/registry';

const message = (error: unknown) =>
  isApiError(error) ? error.message : "That didn't save. Please try again.";
const TRANSFER_DISCLOSURE =
  'Files, database records, chats, build history, domains, secrets and payment connections move with the project. You lose access when the recipient accepts. Your credits and subscription stay with your account.';

/** The name saves on Enter or Save, which only appear once it's changed (Escape puts it back). */
function NameRow({ project }: { project: Project }) {
  const client = useQueryClient();
  const [name, setName] = useState(project.name);
  const [problem, setProblem] = useState<string | null>(null);
  const dirty = name !== project.name;
  const save = useMutation({
    mutationFn: (next: string) => renameProject(project.id, next),
    meta: { suppressErrorToast: true },
    onSuccess: (next) => {
      client.setQueryData(queryKeys.project(project.id), next);
      void client.invalidateQueries({ queryKey: queryKeys.projects(), exact: true });
      void client.invalidateQueries({ queryKey: queryKeys.projectOverview() });
      setName(next.name);
      setProblem(null);
      toast('Project name saved');
    },
    onError: (error) => setProblem(message(error)),
  });
  const discard = () => {
    setName(project.name);
    setProblem(null);
  };
  return (
    <SettingRow
      label="Project name"
      htmlFor="project-name"
      description="Shown in your project list and the editor."
    >
      <form
        className="flex w-full flex-col gap-2 @lg:w-72"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = RenameProjectRequestSchema.safeParse({ name });
          if (!parsed.success) {
            setProblem(parsed.error.issues[0]!.message);
            return;
          }
          setProblem(null);
          save.mutate(parsed.data.name);
        }}
      >
        {/* Save sits inside the field, so typing never changes the row's height (Esc discards). */}
        <div className="relative">
          <Input
            id="project-name"
            value={name}
            maxLength={80}
            autoComplete="off"
            className={cn(SETTINGS_PILL_FIELD, 'pr-16')}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && dirty) {
                event.preventDefault();
                discard();
              }
            }}
            disabled={save.isPending}
            aria-invalid={Boolean(problem)}
            aria-describedby={problem ? 'name-error' : undefined}
          />
          {dirty && (
            <Button
              type="submit"
              size="xs"
              disabled={save.isPending}
              className="absolute top-1/2 right-1 -translate-y-1/2 animate-in duration-200 zoom-in-95 fade-in"
            >
              {save.isPending ? <LoaderCircle aria-hidden className="animate-spin" /> : null}
              Save
            </Button>
          )}
        </div>
        {problem && (
          <p id="name-error" role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
      </form>
    </SettingRow>
  );
}

function General({ project }: { project: Project }) {
  const status = siteStatus(project);
  return (
    <SettingsGroup id="general" title="General">
      {can(project, 'owner') ? (
        <NameRow key={`${project.id}:${project.name}`} project={project} />
      ) : (
        <SettingRow label="Name" layout="beside">
          <p className="truncate text-[13px]">{project.name}</p>
        </SettingRow>
      )}
      {project.access && (
        <SettingRow label="Owner" layout="beside">
          <p className="truncate text-[13px] text-muted-foreground">
            {project.access.ownerName ?? 'Someone else'}
          </p>
        </SettingRow>
      )}
      {can(project, 'edit') && <SiteIconRow project={project} />}
      <SettingRow label="Status" layout="beside">
        <StatusPill tone={SITE_STATUS_TONE[status]}>{SITE_STATUS_LABEL[status]}</StatusPill>
      </SettingRow>
      <SettingRow label="Created" layout="beside">
        <p className="text-[13px] text-muted-foreground">
          {new Date(project.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
        </p>
      </SettingRow>
      <SettingRow label="Project ID" description="Support may ask for it.">
        <span className="flex min-w-0 items-center gap-1">
          <code className="truncate font-mono text-xs text-muted-foreground">{project.id}</code>
          <CopyButton
            iconOnly
            value={project.id}
            label="Copy project ID"
            copiedLabel="Project ID copied"
          />
        </span>
      </SettingRow>
    </SettingsGroup>
  );
}

function Domains({ project }: { project: Project }) {
  const address = `${project.slug}.${env.VITE_ROOT_DOMAIN}${env.VITE_SITES_PORT ? `:${env.VITE_SITES_PORT}` : ''}`;
  // 2026-12-08: the address changes in a popup that checks it's free as it's typed.
  const [changing, setChanging] = useState(false);
  // 2026-12-13: an address shows only while the site is live there. Before the first publish it's chosen in Publish;
  // an offline site keeps its address for when it's published again, and may change it meanwhile.
  const status = siteStatus(project);
  const live = status === 'live' || status === 'live-unpublished';
  const owner = can(project, 'owner');
  return (
    <SettingsGroup id="domains" title="Domains">
      <SettingRow
        label="Platform address"
        description={
          status === 'draft'
            ? 'You choose it when you publish. Free, and keeps working after you connect your own domain.'
            : status === 'offline'
              ? 'Your site is offline. It comes back at its address when you publish again.'
              : 'Free, and keeps working after you connect your own domain.'
        }
      >
        <span className="flex min-w-0 items-center gap-1">
          {live ? (
            <>
              <span className="truncate text-[13px]">{address}</span>
              <CopyButton
                iconOnly
                value={address}
                label="Copy platform address"
                copiedLabel="Platform address copied"
              />
            </>
          ) : (
            <span className="text-[13px] text-muted-foreground">
              {status === 'draft' ? 'Not live yet' : 'Offline'}
            </span>
          )}
          {owner && status !== 'draft' && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              // The same height as the copy icon beside it, and the address's own text size (2026-12-08).
              className="px-2 text-[13px] text-muted-foreground hover:text-foreground"
              onClick={() => setChanging(true)}
            >
              Change
            </Button>
          )}
        </span>
        {owner && status !== 'draft' && (
          <ChangeAddressDialog project={project} open={changing} onOpenChange={setChanging} />
        )}
      </SettingRow>
      <SettingRow
        label="Custom domain"
        description="Use a domain you already own, like yourbusiness.com."
        layout="stacked"
      >
        <DomainConnection />
      </SettingRow>
    </SettingsGroup>
  );
}

/** CODE-EXPORT-PLAN CE5.9: the Code view's GitHub card, here too. Hidden while GitHub isn't set up on the server. */
function GitHub({ project }: { project: Project }) {
  const { data } = useQuery(githubStateQuery(project.id));
  const { hash } = useLocation();
  const shown = Boolean(data?.available);
  // GITHUB-CONNECT-PLAN GC2.3: back from GitHub at `#github`; the section appears only once its state loads.
  useEffect(() => {
    if (shown && hash === '#github') {
      document.getElementById('github')?.scrollIntoView?.({ behavior: 'smooth' });
    }
  }, [shown, hash]);
  if (!data?.available) return null;
  return (
    <SettingsGroup
      id="github"
      title="GitHub"
      description="Keep your site's code in a GitHub repository you own, updated with every change."
    >
      <div className="p-4">
        <GitHubPanel project={project} state={data} returnTo="settings" />
      </div>
    </SettingsGroup>
  );
}

function PendingTransfer({
  transfer,
  busy,
  onCancel,
  onResend,
}: {
  transfer: ProjectTransfer;
  busy: boolean;
  onCancel: () => void;
  onResend: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.max(
    0,
    Math.ceil((new Date(transfer.lastAttemptAt).getTime() + 60_000 - now) / 1000),
  );
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3 text-[13px]">
      <div>
        <p>
          Waiting for <strong className="font-medium break-all">{transfer.recipientEmail}</strong>{' '}
          to accept
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          The invitation expires{' '}
          {new Date(transfer.expiresAt).toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
          .
        </p>
      </div>
      {transfer.keepSender && (
        <p className="text-xs text-muted-foreground">
          You asked to stay on the team as a developer.
        </p>
      )}
      {transfer.delivery === 'failed' && (
        <p role="alert" className="text-xs text-destructive">
          The invitation email could not be sent. Resend to try again. Ownership has not changed.
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" disabled={busy || remaining > 0} onClick={onResend}>
          {remaining ? `Resend in ${remaining}s` : 'Resend invitation'}
        </Button>
        <Button size="xs" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel invitation
        </Button>
      </div>
    </div>
  );
}

/** Handing the project to another account, in a popup: what moves and what they lose is read before it's sent. */
function TransferDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [email, setEmail] = useState('');
  // TEAMS-PLAN TM6 (§8): only where projects can be shared (the edition's Team rows).
  const teams = Boolean(edition().ProjectTeam);
  const [keepMe, setKeepMe] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = useMutation({
    meta: { suppressErrorToast: true },
    mutationFn: () => sendTransfer(projectId, email.trim(), teams && keepMe),
    onSuccess: (transfer) => {
      // The row says who it waits for as the popup closes, not a moment later.
      client.setQueryData(settingsQuery(projectId).queryKey, (old) => old && { ...old, transfer });
      void client.invalidateQueries({ queryKey: settingsKey(projectId) });
      change(false);
    },
    onError: (error) => setProblem(message(error)),
  });
  const change = (next: boolean) => {
    onOpenChange(next);
    if (next) return;
    setEmail('');
    setKeepMe(false);
    setProblem(null);
  };
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => !send.isPending && change(next)}
      title="Transfer ownership"
      description={TRANSFER_DISCLOSURE}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={send.isPending}
            onClick={() => change(false)}
          >
            Cancel
          </Button>
          <Button type="submit" form="transfer-form" disabled={send.isPending}>
            {send.isPending && <LoaderCircle aria-hidden className="animate-spin" />}
            Send invitation
          </Button>
        </>
      }
    >
      <form
        id="transfer-form"
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!CreateProjectTransferSchema.safeParse({ email: email.trim() }).success) {
            setProblem('Enter a valid email.');
            return;
          }
          setProblem(null);
          send.mutate();
        }}
      >
        <FormField
          id="recipient-email"
          label="New owner’s email"
          error={problem ? { message: problem } : undefined}
        >
          <Input
            type="email"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the first field in the popup
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            {...fieldAria('recipient-email', problem ? { message: problem } : undefined)}
          />
        </FormField>
        {teams && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={keepMe}
              onChange={(event) => setKeepMe(event.target.checked)}
              className="size-4 accent-primary"
            />
            Keep me on the team as a developer
          </label>
        )}
        <p className="text-xs text-muted-foreground">
          They can create an account before accepting. Invitations expire after seven days.
          {teams && ' They can untick keeping you on when they accept.'}
        </p>
      </form>
    </ResponsiveDialog>
  );
}

/** Who owns the project, who else works on it (`team`, the edition's), and handing it over. */
function Ownership({ projectId, team }: { projectId: string; team: ReactNode }) {
  const client = useQueryClient();
  const query = useQuery(settingsQuery(projectId));
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pending = useMutation({
    meta: { suppressErrorToast: true },
    mutationFn: async (action: 'resend' | 'cancel') => {
      if (action === 'resend') await resendTransfer(projectId);
      else await cancelTransfer(projectId);
    },
    onSuccess: async () => {
      setProblem(null);
      await client.invalidateQueries({ queryKey: settingsKey(projectId) });
    },
    onError: (error) => setProblem(message(error)),
  });
  const transfer = query.data?.transfer ?? null;
  return (
    <SettingsGroup id="ownership" title="Ownership">
      {query.isPending ? (
        <p className="px-4 py-3.5 text-[13px] text-muted-foreground">Loading owner…</p>
      ) : query.isError ? (
        <div className="px-4 py-3.5">
          <InlineError message="Owner details didn't load." onRetry={() => void query.refetch()} />
        </div>
      ) : (
        <SettingRow label="Owner" layout="beside">
          <div className="min-w-0 text-right text-[13px]">
            <p className="truncate font-medium">{query.data.owner.name || 'Project owner'}</p>
            <p className="truncate text-xs text-muted-foreground">{query.data.owner.email}</p>
          </div>
        </SettingRow>
      )}
      {team}
      {query.data && (
        <SettingRow
          label="Transfer ownership"
          description="Hand this project to another account, for example a client you built it for."
          layout={transfer ? 'stacked' : 'responsive'}
        >
          {transfer ? (
            <PendingTransfer
              transfer={transfer}
              busy={pending.isPending}
              onCancel={() => pending.mutate('cancel')}
              onResend={() => pending.mutate('resend')}
            />
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
              Transfer
            </Button>
          )}
          {problem && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {problem}
            </p>
          )}
          <TransferDialog projectId={projectId} open={open} onOpenChange={setOpen} />
        </SettingRow>
      )}
    </SettingsGroup>
  );
}

export function Component() {
  const project = useProject();
  const { ProjectTeam } = edition();
  const owner = can(project, 'owner');
  const team = ProjectTeam && (
    <Suspense fallback={null}>
      <ProjectTeam project={project} />
    </Suspense>
  );
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ behavior: 'smooth' });
  }, [hash]);
  return (
    <div className="@container w-full">
      <h1 className="sr-only">Settings</h1>
      <div className="flex flex-col">
        <General project={project} />
        {/* TEAMS-PLAN TM1.5: someone the project is shared with sees what their rights open (TEAMS-PLAN §3). */}
        {(owner || can(project, 'domains')) && <Domains project={project} />}
        {/* CLONE-IMPORT-PLAN LF4.1: form settings moved to Leads; this pointer stays for a release. */}
        {can(project, 'customers') && (
          <SettingsGroup id="form-origins" title="Forms">
            <SettingRow label="Where your forms send" layout="beside">
              <Button asChild size="sm" variant="ghost">
                <Link to={`/projects/${project.id}/contacts?settings=forms`}>
                  Leads → Form settings
                </Link>
              </Button>
            </SettingRow>
          </SettingsGroup>
        )}
        {owner && <GitHub project={project} />}
        {/* SHARED-DATA-PLAN SD6 */}
        {owner && <DataHomeSettings key={`data:${project.id}`} projectId={project.id} />}
        {/* CODE-EXPORT-PLAN CE6.1 */}
        {can(project, 'customers') && <DataExportSettings projectId={project.id} />}
        {/* The Team (hosted): members and invites, rows of the owner's Ownership card (you, 2026-12-23); a member gets
            a section of its own, with Leave. */}
        {owner ? <Ownership key={project.id} projectId={project.id} team={team} /> : team}
        {project.status === 'PUBLISHED' && can(project, 'publish') && (
          <SettingsGroup id="publishing" title="Publishing">
            <SettingRow
              label="Take your project offline"
              description="Visitors see a “coming soon” page until you publish again."
            >
              <TakeOffline projectId={project.id} />
            </SettingRow>
          </SettingsGroup>
        )}
      </div>
    </div>
  );
}
