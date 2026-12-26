import {
  BACKEND_CONNECTED_OPTION,
  BACKEND_CONNECTED_TEXT,
  type BackendAskData,
} from '@repo/shared/agent';
import type { BackendChangeStatus, ProjectBackendState } from '@repo/shared/backend';
import { useQuery } from '@tanstack/react-query';
import { Check, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { AutoHeight } from '@/components/common/AutoHeight';
import { Button } from '@/components/ui/button';
import { askOwner, can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';
import { backendChangesQuery, backendQuery } from './api';
import { ChangeRequest } from './ChangeRequest';
import { Problem } from './ConnectSteps';
import { useConnectSupabase } from './connect';
import { SupabaseMark } from './SupabaseMark';

/** Sends a message as the owner; `optionId` says it's the answer to a card. */
type Send = (text: string, optionId?: string) => void;

/** Said by the owner's tap; the AI goes on without the parts that need it. */
const NOT_NOW = 'Not now. Carry on with what works without Supabase.';

/**
 * EXTERNAL-BACKEND-PLAN EB9.3: what the chat's AI needs from the owner for their Supabase, in the conversation. How it
 * stands comes from the server each time, so a reload, another tab and the Supabase page always say the same.
 */
export function ChatBackendAsk({ data, onSend }: { data: BackendAskData; onSend?: Send }) {
  return (
    <div className="w-full max-w-lg animate-rise rounded-2xl bg-card ring-1 ring-border motion-reduce:animate-none">
      <AutoHeight>
        {data.kind === 'connect' ? (
          <ConnectAsk onSend={onSend} />
        ) : (
          <ChangeAsk changeId={data.changeId} title={data.title} />
        )}
      </AutoHeight>
    </div>
  );
}

/** Approved, and still so: a new Supabase project can be made, or the one there is works. */
function isConnected({ backend, connections }: ProjectBackendState): boolean {
  return backend ? backend.status !== 'revoked' : connections.some((row) => row.status === 'ok');
}

/** `onSend` missing: an older card, already behind the conversation. It keeps only what it says. */
function ConnectAsk({ onSend }: { onSend?: Send }) {
  const project = useProject();
  const { pathname, search } = useLocation();
  const state = useQuery(backendQuery(project.id));
  // Back to this chat after Supabase's own page.
  const trip = useConnectSupabase(project.id, 'dashboard', pathname + search);
  const canManage = state.data?.canManage ?? true;

  if (state.data && isConnected(state.data)) {
    return (
      <Row title="Supabase is connected" done>
        {onSend && (
          <Button
            type="button"
            size="sm"
            onClick={() => onSend(BACKEND_CONNECTED_TEXT, BACKEND_CONNECTED_OPTION)}
          >
            Continue
          </Button>
        )}
      </Row>
    );
  }
  if (!onSend) return <Row title="Asked to connect Supabase" />;
  if (!canManage) {
    return (
      <Row title="This needs Supabase">
        <p className="text-[13px] text-pretty text-muted-foreground">
          Only {askOwner(project)} can connect it to this project. Once they did, carry on here.
        </p>
      </Row>
    );
  }
  if (state.data?.available === false) {
    return (
      <Row title="This needs Supabase">
        <p className="text-[13px] text-pretty text-muted-foreground">
          It can’t be connected to this project.
        </p>
      </Row>
    );
  }
  return (
    <Row title="Connect your own Supabase">
      <p className="text-[13px] text-pretty text-muted-foreground">
        Saved data, accounts and files live in your own Supabase account, free to start. You approve
        it once, and the AI sets up the rest.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          onClick={trip.connect}
          disabled={trip.busy || state.isPending}
        >
          {trip.busy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
          {trip.finishing ? 'Connecting Supabase' : 'Connect Supabase'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onSend(NOT_NOW)}
          disabled={trip.busy}
        >
          Not now
        </Button>
      </div>
      {trip.error ? (
        <Problem error={trip.error} />
      ) : (
        trip.cancelled &&
        !trip.busy && (
          <output className="animate-rise text-[13px] motion-reduce:animate-none">
            Supabase wasn’t approved. Connect again when you’re ready.
          </output>
        )
      )}
    </Row>
  );
}

const ANSWERED: Record<Exclude<BackendChangeStatus, 'waiting' | 'running'>, string> = {
  applied: 'Done',
  failed: 'It didn’t work, nothing changed',
  declined: 'Left as it was',
  expired: 'Not answered in time, nothing changed',
};

/** The same question, answered through the same endpoint, as on the Supabase page. */
function ChangeAsk({ changeId, title }: { changeId: string; title: string }) {
  const project = useProject();
  const changes = useQuery({
    ...backendChangesQuery(project.id),
    enabled: can(project, 'code'),
  });
  const change = changes.data?.changes.find((row) => row.id === changeId);
  if (change && (change.status === 'waiting' || change.status === 'running')) {
    return (
      <ChangeRequest projectId={project.id} change={change} canAnswer={can(project, 'owner')} />
    );
  }
  return (
    <Row title={title} done={change?.status === 'applied'}>
      <p className="text-xs text-muted-foreground">
        {change
          ? ANSWERED[change.status as keyof typeof ANSWERED]
          : changes.isPending && changes.fetchStatus !== 'idle'
            ? 'Loading'
            : `The answer is on the Supabase page, from ${askOwner(project)}.`}
      </p>
    </Row>
  );
}

function Row({ title, done, children }: { title: string; done?: boolean; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 p-4">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-foreground/[0.08] bg-foreground/[0.03]">
        {done ? (
          <Check aria-hidden className="size-4 text-success" />
        ) : (
          <SupabaseMark className="size-4" />
        )}
      </span>
      <div className="flex min-h-8 min-w-0 flex-1 flex-col items-start justify-center gap-2.5">
        <p className="text-sm font-medium text-pretty [overflow-wrap:anywhere]">{title}</p>
        {children}
      </div>
    </div>
  );
}
