import type { Project } from '@repo/shared';
import {
  type BackendChange,
  type BackendOverviewDto,
  type BackendStatus,
  type ConnectedBackend,
  type ProjectBackendState,
  SIGN_IN_EMAILS_WORDS,
  type SignInMethod,
} from '@repo/shared/backend';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { Button } from '@/components/ui/button';
import { formatExactTime, formatRelativeTime } from '@/features/agent/format-time';
import {
  backendChangesQuery,
  backendErrorMessage,
  backendOverviewQuery,
  backendQuery,
  useCheckBackend,
  useDisconnectBackend,
  useWakeBackend,
} from '@/features/backend/api';
import { AccessList } from '@/features/backend/AccessList';
import { useConnectSupabase } from '@/features/backend/connect';
import { ChangeRequest } from '@/features/backend/ChangeRequest';
import {
  ChooseProject,
  ConnectCard,
  ConnectIntro,
  Problem,
  Starting,
} from '@/features/backend/ConnectSteps';
import { OverviewSkeleton, useKeepShape } from '@/features/backend/OverviewSkeleton';
import { OwnerStep } from '@/features/backend/OwnerStep';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import { FUNCTION_STATE_WORDS, functionWords } from '@/features/backend/words';
import { askOwner, can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';
import { toast } from '@/lib/toast';

const RECENT = 8;

/** EXTERNAL-BACKEND-PLAN EB6.1: a project's Supabase tab: its owner's own Supabase, in every state it can be in. */
export function Component() {
  const project = useProject();
  const state = useQuery(backendQuery(project.id));
  const [choosing, setChoosing] = useState(false);
  // EB6.15: a project that started while the owner watched stays on "Setting up" until what's in it is loaded.
  const [watched, setWatched] = useState(false);
  const status = state.data?.backend?.status;
  if (status === 'starting' && !watched) setWatched(true);
  const linking = watched && status === 'ready' && can(project, 'code');
  const overview = useQuery({ ...backendOverviewQuery(project.id), enabled: linking });
  const changes = useQuery({ ...backendChangesQuery(project.id), enabled: linking });
  if (state.isPending) return <FullPageSpinner />;
  if (state.isError) {
    return (
      <div className="p-6">
        <InlineError message="The backend didn’t load." onRetry={() => void state.refetch()} />
      </div>
    );
  }
  const { backend, canManage, available, blocked, connections } = state.data;
  if (backend && !(choosing && (backend.status === 'gone' || backend.status === 'failed'))) {
    const loading = linking && (overview.isPending || changes.isPending);
    if (backend.status === 'starting' || loading) {
      return (
        <ConnectCard step="starting">
          <Starting name={backend.name} linking={loading} />
        </ConnectCard>
      );
    }
    return (
      <Connected project={project} state={state.data} backend={backend} onChoose={setChoosing} />
    );
  }
  if (!available) {
    return <Plain title="Not available here">Supabase can’t be connected to this project.</Plain>;
  }
  if (!canManage) {
    return (
      <Plain title="Supabase isn’t connected">
        Only {askOwner(project)} can connect it to this project.
      </Plain>
    );
  }
  if (blocked) return <Plain title="Supabase can’t be connected here">{blocked}</Plain>;
  const approved = connections.some((row) => row.status === 'ok');
  return (
    <ConnectCard step={approved ? 'choose' : 'intro'}>
      {approved ? (
        <ChooseProject project={project} returnTo="dashboard" connections={connections} />
      ) : (
        <ConnectIntro project={project} returnTo="dashboard" />
      )}
    </ConnectCard>
  );
}

function Plain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <ConnectCard step="plain">
      <div className="flex flex-col gap-1.5">
        <p className="text-base font-semibold tracking-tight">{title}</p>
        <p className="text-[15px] text-pretty text-muted-foreground">{children}</p>
      </div>
    </ConnectCard>
  );
}

const STATUS: Record<BackendStatus, { label: string; tone: StatusTone }> = {
  starting: { label: 'Starting', tone: 'info' },
  ready: { label: 'Working', tone: 'success' },
  paused: { label: 'Paused', tone: 'warning' },
  revoked: { label: 'Reconnect needed', tone: 'warning' },
  unreachable: { label: 'Not answering', tone: 'warning' },
  gone: { label: 'Gone', tone: 'danger' },
  failed: { label: 'Didn’t start', tone: 'danger' },
};

function Connected({
  project,
  state,
  backend,
  onChoose,
}: {
  project: Project;
  state: ProjectBackendState;
  backend: ConnectedBackend;
  onChoose: (choosing: boolean) => void;
}) {
  const seesCode = can(project, 'code');
  const overview = useQuery({ ...backendOverviewQuery(project.id), enabled: seesCode });
  const changes = useQuery({ ...backendChangesQuery(project.id), enabled: seesCode });
  const [disconnecting, setDisconnecting] = useState(false);
  const status = STATUS[backend.status];
  const all = changes.data?.changes ?? [];
  const open = all.filter((row) => row.status === 'waiting' || row.status === 'running');
  const past = all.filter((row) => !open.includes(row)).slice(0, RECENT);
  const steps = overview.data?.steps ?? [];
  // EB6.14: what was shown stays when Supabase doesn't answer a later look; its changes come in place.
  const latest = overview.data?.now ?? null;
  const [shown, setShown] = useState(latest);
  if (latest && latest !== shown) setShown(latest);
  const now = latest ?? shown;
  useKeepShape(project.id, latest);
  const loading = seesCode && (overview.isPending || changes.isPending);

  return (
    <div className="@container flex min-w-0 flex-col motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in-0">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-3 px-9 pt-6 @lg:px-12">
        <SupabaseMark className="size-8" />
        <div className="flex min-w-0 flex-1 basis-40 flex-col">
          <h1 className="truncate text-lg font-semibold tracking-tight">{backend.name}</h1>
          <p className="truncate text-xs text-muted-foreground">
            Supabase
            {backend.organizationName && ` · ${backend.organizationName}`}
            {backend.regionLabel && ` · ${backend.regionLabel}`}
          </p>
        </div>
        <StatusPill tone={status.tone}>{status.label}</StatusPill>
        {state.canManage && backend.status !== 'gone' && (
          <Button asChild size="sm" variant="outline">
            <a href={backend.dashboardUrl} target="_blank" rel="noreferrer">
              Open in Supabase <ArrowUpRight aria-hidden />
            </a>
          </Button>
        )}
      </header>

      {backend.status !== 'ready' && (
        <StateNotice
          project={project}
          backend={backend}
          canManage={state.canManage}
          onChoose={onChoose}
        />
      )}
      {backend.status === 'ready' && backend.problem && <Note>{backend.problem}</Note>}
      {backend.sharedWith.length > 0 && (
        <Note>
          {backend.sharedWith.map((row) => row.name).join(' and ')}{' '}
          {backend.sharedWith.length === 1 ? 'uses' : 'use'} the same Supabase project: a change to
          the data here changes it there too.
        </Note>
      )}

      {open.length > 0 && (
        <SettingsGroup id="waiting" title="Waiting for your yes">
          {open.map((change) => (
            <ChangeRequest
              key={change.id}
              projectId={project.id}
              change={change}
              canAnswer={state.canManage}
            />
          ))}
        </SettingsGroup>
      )}
      {!loading && steps.length > 0 && (
        <SettingsGroup
          id="needs-you"
          title="Needs you"
          description="Things only you can do. Your AI wrote these steps."
        >
          {steps.map((step) => (
            <OwnerStep key={step.id} projectId={project.id} step={step} canDo={state.canManage} />
          ))}
        </SettingsGroup>
      )}

      {seesCode && backend.status === 'ready' && (
        <>
          {!loading && !latest && (
            <Note>
              {now
                ? 'Supabase didn’t answer just now, so this may be out of date.'
                : 'Supabase didn’t answer just now, so its tables and functions aren’t shown.'}{' '}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => void overview.refetch()}
              >
                Try again
              </button>
            </Note>
          )}
          {loading ? <OverviewSkeleton projectId={project.id} /> : now && <WhatsThere now={now} />}
        </>
      )}

      {!loading && past.length > 0 && (
        <SettingsGroup id="changes" title="Recent changes">
          {past.map((change) => (
            <PastChange key={change.id} change={change} />
          ))}
        </SettingsGroup>
      )}

      {state.canManage && (
        <SettingsGroup id="connection" title="Connection">
          <SettingRow
            label="Disconnect"
            layout="beside"
            description="Your Supabase project, its data and its functions stay yours, as they are."
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDisconnecting(true)}
            >
              Disconnect
            </Button>
          </SettingRow>
        </SettingsGroup>
      )}
      <Disconnect
        project={project}
        name={backend.name}
        open={disconnecting}
        onOpenChange={setDisconnecting}
      />
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p
      role="note"
      className="mx-5 mt-5 animate-rise rounded-xl bg-muted/60 px-4 py-3 text-[13px] text-pretty motion-reduce:animate-none @lg:mx-8"
    >
      {children}
    </p>
  );
}

/** What the backend's state means for the site, and the one thing to do about it. */
function StateNotice({
  project,
  backend,
  canManage,
  onChoose,
}: {
  project: Project;
  backend: ConnectedBackend;
  canManage: boolean;
  onChoose: (choosing: boolean) => void;
}) {
  const again = useConnectSupabase(project.id, 'dashboard');
  const wake = useWakeBackend(project.id);
  const check = useCheckBackend(project.id);
  const text: Record<Exclude<BackendStatus, 'ready' | 'starting'>, string> = {
    paused:
      'Supabase paused this project after a quiet week. Your app’s data is safe, but visitors can’t reach it until you wake it up.',
    revoked:
      'Your approval on Supabase ended. Your site still works, but your AI can’t change the backend until you reconnect.',
    unreachable: 'Supabase isn’t answering right now. Your site isn’t changed.',
    gone: 'This Supabase project was deleted there, so your app has no data to work with.',
    failed: 'Supabase couldn’t start this project. Choose another, or make a new one.',
  };
  const action =
    backend.status === 'paused'
      ? { label: 'Wake it up', run: () => wake.mutate(), busy: wake.isPending }
      : backend.status === 'revoked'
        ? { label: 'Reconnect', run: again.connect, busy: again.busy }
        : backend.status === 'unreachable'
          ? { label: 'Try again', run: () => check.mutate(), busy: check.isPending }
          : { label: 'Choose another', run: () => onChoose(true), busy: false };
  const error = wake.error ?? again.error ?? check.error;
  return (
    <div className="mx-5 mt-6 flex animate-rise flex-col items-start gap-3 rounded-2xl border border-foreground/[0.08] bg-card px-4 py-4 motion-reduce:animate-none @lg:mx-8">
      <p className="text-[13px] text-pretty">
        {text[backend.status as keyof typeof text]}
        {backend.status === 'paused' &&
          backend.freePlan &&
          ' Supabase’s paid plan never pauses projects.'}
      </p>
      {canManage ? (
        <Button type="button" size="sm" onClick={action.run} disabled={action.busy}>
          {action.busy && <Loader2 aria-hidden className="animate-spin" />}
          {action.label}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">Ask {askOwner(project)} to look at this.</p>
      )}
      {error && <Problem error={error} />}
    </div>
  );
}

const METHOD_WORDS: Record<SignInMethod, string> = {
  'email-link': 'An emailed link',
  'email-code': 'An emailed code',
  password: 'Email and password',
  google: 'Google',
};

function WhatsThere({ now }: { now: NonNullable<BackendOverviewDto['now']> }) {
  const methods = now.signIn.methods?.map((method) => METHOD_WORDS[method]) ?? [];
  return (
    <>
      {now.problems.length > 0 && (
        <SettingsGroup
          id="problems"
          title="Worth a look"
          description="Ask your AI to fix these. A table open to everyone stops publishing."
        >
          {now.problems.map((problem) => (
            <p key={problem} className="px-4 py-3 text-[13px] text-pretty">
              {problem}
            </p>
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup id="access" title="Who can see what">
        {now.access.length > 0 ? (
          <div className="px-4 py-4">
            <AccessList access={now.access} />
          </div>
        ) : (
          <p className="px-4 py-4 text-[13px] text-muted-foreground">
            No data yet. Tell your AI what the app should keep, like bookings or notes.
          </p>
        )}
      </SettingsGroup>
      {now.functions.length > 0 && (
        <SettingsGroup id="functions" title="Functions">
          {now.functions.map((row) => {
            const state = FUNCTION_STATE_WORDS[row.state];
            return (
              <div key={row.name} className="flex items-center gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-mono text-xs font-medium">{row.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {functionWords(row)}
                    {row.deployedAt && ` · live since ${formatExactTime(row.deployedAt)}`}
                  </span>
                </div>
                <StatusPill tone={state.tone}>{state.label}</StatusPill>
              </div>
            );
          })}
        </SettingsGroup>
      )}
      <SettingsGroup id="sign-in" title="Sign-in">
        <SettingRow label="How visitors sign in" layout="beside">
          <span className="text-[13px] text-muted-foreground">
            {methods.length > 0 ? methods.join(', ') : 'Not set up yet'}
          </span>
        </SettingRow>
        {methods.length > 0 && (
          <SettingRow label="Emails to visitors" layout="beside">
            <span className="text-[13px] text-pretty text-muted-foreground">
              {SIGN_IN_EMAILS_WORDS[now.signIn.emails]}
            </span>
          </SettingRow>
        )}
        <SettingRow label="New accounts" layout="beside">
          <span className="text-[13px] text-muted-foreground">
            {now.signIn.newAccounts === 'open' ? 'Anyone can make one' : 'Only people you add'}
          </span>
        </SettingRow>
        {now.accounts !== null && (
          <SettingRow label="Accounts" layout="beside">
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {now.accounts.toLocaleString()}
            </span>
          </SettingRow>
        )}
      </SettingsGroup>
    </>
  );
}

const PAST: Partial<Record<BackendChange['status'], { label: string; tone: StatusTone }>> = {
  applied: { label: 'Done', tone: 'success' },
  failed: { label: 'Didn’t work', tone: 'danger' },
  declined: { label: 'You said no', tone: 'neutral' },
  expired: { label: 'Not answered', tone: 'neutral' },
};

function PastChange({ change }: { change: BackendChange }) {
  const state = PAST[change.status];
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] text-pretty">{change.summary}</span>
        <span className="text-xs text-muted-foreground">
          {change.clientName ?? 'Your AI'} ·{' '}
          {formatRelativeTime(change.appliedAt ?? change.createdAt)}
          {change.error && ` · ${change.error}`}
        </span>
        {/* It ran without a question, so what it can do is said here (EB6.11). */}
        {change.status === 'applied' &&
          !change.asked &&
          change.risks.map((risk) => (
            <span key={risk} className="text-xs text-pretty text-muted-foreground">
              {risk}
            </span>
          ))}
      </div>
      {state && <StatusPill tone={state.tone}>{state.label}</StatusPill>}
    </div>
  );
}

function Disconnect({
  project,
  name,
  open,
  onOpenChange,
}: {
  project: Project;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const disconnect = useDisconnectBackend(project.id);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Disconnect ${name}?`}
      description="Your AI can’t change this backend any more, and we stop checking who can see its data and sending its sign-in emails. Your Supabase project and everything in it stay as they are, and pages that use it keep working. If visitors sign in by email, add your own email service on Supabase."
      confirmLabel="Disconnect"
      destructive
      onConfirm={async () => {
        try {
          await disconnect.mutateAsync();
          toast('Disconnected');
        } catch (error) {
          toast.error(backendErrorMessage(error));
          throw error;
        }
      }}
    />
  );
}
