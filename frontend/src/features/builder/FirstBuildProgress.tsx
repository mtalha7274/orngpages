import { type BuildKind, type BuildStatusData, buildStatusLine } from '@repo/shared/agent';
import {
  type ActivityStep,
  FILE_TOOLS,
  hostForClient,
  type LogEntryDto,
  type LogWorking,
  stillWorking,
} from '@repo/shared/mcp';
import { Check, LoaderCircle, RotateCcw } from 'lucide-react';
import { AgentAvatar } from '@/components/agent/AgentAvatar';
import { Button } from '@/components/ui/button';
import { useElapsed, useNow } from '@/features/agent/build-status';
import { AppLogo } from '@/features/mcp/AppLogo';
import { cn } from '@/lib/utils';

/** A soft, still outline of a page: a header, a hero and a row of cards. Nothing of the real site shows through. */
function PageSkeleton() {
  const block = 'rounded-lg bg-foreground/[0.05]';
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden p-6 sm:p-10">
      <div className="mx-auto flex h-full max-w-4xl animate-pulse flex-col gap-8 [animation-duration:2.4s]">
        <div className="flex items-center justify-between">
          <div className={`h-5 w-28 ${block}`} />
          <div className="flex gap-3">
            <div className={`h-4 w-12 ${block}`} />
            <div className={`h-4 w-12 ${block}`} />
            <div className={`h-4 w-16 ${block}`} />
          </div>
        </div>
        <div className="grid flex-none gap-6 sm:grid-cols-2">
          <div className="flex flex-col justify-center gap-3">
            <div className={`h-9 w-11/12 ${block}`} />
            <div className={`h-9 w-3/4 ${block}`} />
            <div className={`mt-2 h-3 w-full ${block}`} />
            <div className={`h-3 w-5/6 ${block}`} />
            <div className={`mt-3 h-9 w-32 rounded-full bg-foreground/[0.07]`} />
          </div>
          <div className={`hidden aspect-[4/3] sm:block ${block}`} />
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className={`flex flex-col gap-2 ${index === 2 ? 'hidden sm:flex' : ''}`}
            >
              <div className={`aspect-square ${block}`} />
              <div className={`h-3 w-2/3 ${block}`} />
              <div className={`h-3 w-1/3 ${block}`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const NOUN: Record<BuildKind, string> = { site: 'site', store: 'store', app: 'app' };

type RowState = 'current' | 'done' | 'retry';
interface Row {
  key: string;
  label: string;
  state: RowState;
}

/** A finished phase, said as done. */
function doneLabel(status: BuildStatusData): string {
  const noun = NOUN[status.kind];
  switch (status.phase) {
    case 'plan':
      return `Planned your ${noun}`;
    case 'data':
      return `Added sample ${status.samples ?? 'data'}`;
    case 'check':
      return 'Checked it in a browser';
    case 'finish':
      return 'Added the finishing touches';
    default:
      return `Saved your ${noun}`;
  }
}

/**
 * BUILDER-ENHANCEMENTS J9: the canvas's list, from the run's own phases (`data-build-status`), never the model's tool
 * labels. A write is ticked only once it saved; a refused draft shows as "didn't pass its checks" with a retry mark, and
 * the try under way says which try it is.
 */
export function canvasRows(log: readonly BuildStatusData[], working: boolean): Row[] {
  const rows: Row[] = [];
  log.forEach((status, index) => {
    const next = log[index + 1];
    const current = working && index === log.length - 1;
    const key = `${status.phase}-${index}`;
    if (status.phase === 'saved') {
      // A marker: it ticks the write before it. Shown on its own only while nothing has come after it.
      if (!next) {
        rows.push({ key, label: doneLabel(status), state: 'done' });
      }
      return;
    }
    if (current) {
      rows.push({ key, label: buildStatusLine(status), state: 'current' });
      return;
    }
    if (status.phase === 'write' || status.phase === 'fix') {
      if (next?.phase === 'saved') {
        rows.push({
          key,
          label: status.phase === 'fix' ? 'Fixed the problems' : `Wrote your ${NOUN[status.kind]}`,
          state: 'done',
        });
      } else {
        rows.push({
          key,
          label:
            status.phase === 'fix'
              ? "Some problems weren't fixed yet"
              : "The first draft didn't pass its checks",
          state: 'retry',
        });
      }
      return;
    }
    rows.push({ key, label: doneLabel(status), state: 'done' });
  });
  return rows.slice(-6);
}

function RowIcon({ state }: { state: RowState }) {
  if (state === 'current') {
    return <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />;
  }
  if (state === 'retry') {
    return <RotateCcw aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  }
  return <Check aria-hidden className="size-4 shrink-0 text-success" />;
}

/**
 * PROTOTYPE-QUALITY-PLAN PQ3: the preview until a build has saved. A calm canvas (a page's soft outline) and, while the
 * AI works, where the build really is. No site, template or half-built page shows until a build saves; then the site
 * fades in. Whether to show it comes from the project (`firstSiteReady`), so a refresh mid-build shows the canvas again.
 * BUILDER-ENHANCEMENTS J10: a first build that ended with nothing saved keeps the canvas, says so, and offers Continue.
 */
export function FirstBuildProgress({
  kind,
  log,
  working,
  stopped,
  onContinue,
}: {
  kind: BuildKind;
  log: readonly BuildStatusData[];
  working: boolean;
  /** A first build ran and nothing of it saved. */
  stopped: boolean;
  onContinue: () => void;
}) {
  const noun = NOUN[kind];
  const rows = canvasRows(log, working);
  const elapsed = useElapsed(working ? log[0]?.startedAt : undefined);

  const title = working
    ? `Building your ${noun}`
    : stopped
      ? `Your ${noun} isn't ready yet`
      : `Your ${noun} appears here`;
  const body = working
    ? `It shows here once it's built and saved.`
    : stopped
      ? `The first version didn't pass its checks, so nothing was saved yet. Continue picks up where it left off.`
      : 'Once it is built and checked. Tell the AI about your project in the chat.';

  return (
    <div className="absolute inset-0 z-20 bg-background">
      <PageSkeleton />
      <div className="absolute inset-0 flex items-center justify-center p-4">
        <output
          aria-live="polite"
          className="block w-full max-w-sm animate-in rounded-3xl bg-card/95 p-6 shadow-elevated ring-1 ring-border backdrop-blur-sm duration-500 zoom-in-95 fade-in"
        >
          <div className="flex items-center gap-3">
            <AgentAvatar size="md" state={working ? 'thinking' : 'idle'} />
            <div className="min-w-0">
              <p className="font-heading text-lg font-bold">
                {title}
                {elapsed && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground tabular-nums">
                    {elapsed}
                  </span>
                )}
              </p>
              <p className="text-sm text-muted-foreground">{body}</p>
            </div>
          </div>
          {working && (
            <ol className="mt-5 flex flex-col gap-2 text-sm">
              {rows.length === 0 && (
                <li className="flex items-center gap-2 text-muted-foreground">
                  <LoaderCircle aria-hidden className="size-4 animate-spin" />
                  Getting started…
                </li>
              )}
              {rows.map((row) => (
                <li
                  key={row.key}
                  className={cn(
                    'flex animate-in items-center gap-2 duration-500 fade-in',
                    row.state !== 'current' && 'text-muted-foreground',
                  )}
                >
                  <RowIcon state={row.state} />
                  <span className="min-w-0">{row.label}</span>
                </li>
              ))}
            </ol>
          )}
          {!working && stopped && (
            <div className="mt-5 flex justify-end">
              <Button type="button" onClick={onContinue} className="rounded-full">
                Continue
              </Button>
            </div>
          )}
        </output>
      </div>
    </div>
  );
}

/** MF4.12: the owner's AI saved a change to the site's files (a write, an edit, a delete), as the log shows it. */
export function appSavedFiles(entries: readonly LogEntryDto[] | undefined): boolean {
  return (entries ?? []).some(
    (entry) =>
      entry.kind === 'ACTIVITY' &&
      ((entry.data.steps as ActivityStep[] | undefined) ?? []).some(
        (step) => FILE_TOOLS.has(step.tool) && step.versionId,
      ),
  );
}

/**
 * MCP-FIRST-PLAN MF4.12: the same calm canvas while the owner's own AI builds the first version (the AI chat off),
 * instead of the empty base project. While it works, who and what it's doing (the log's `working`); otherwise where
 * the site will come from. It gives way at the AI's first saved change, or when the owner asks to see the page.
 */
export function OwnAiBuildProgress({
  kind,
  working,
  app,
  onShowPage,
}: {
  kind: BuildKind;
  working: LogWorking | null | undefined;
  /** The connected app's name, if one is connected. */
  app: string | null;
  onShowPage: () => void;
}) {
  const noun = NOUN[kind];
  const now = useNow();
  const active = working && stillWorking(working, now) ? working : null;
  const elapsed = useElapsed(active?.since);
  const who = active?.clientName ?? app;
  const title = active ? `Building your ${noun}` : `Your ${noun} appears here`;
  const body = active
    ? `It shows here once ${active.clientName} saves the first version.`
    : app
      ? `Once ${app} builds it. Tell it what you want in its own chat.`
      : 'Once your AI builds it. Connect it on the left to start.';
  return (
    <div className="absolute inset-0 z-20 bg-background">
      <PageSkeleton />
      <div className="absolute inset-0 flex items-center justify-center p-4">
        <output
          aria-live="polite"
          className="block w-full max-w-sm animate-in rounded-3xl bg-card/95 p-6 shadow-elevated ring-1 ring-border backdrop-blur-sm duration-500 zoom-in-95 fade-in"
        >
          <div className="flex items-center gap-3">
            {who ? (
              <AppLogo
                host={hostForClient(who) ?? { id: 'generic', name: who }}
                className="size-8"
              />
            ) : (
              <AgentAvatar size="md" state="idle" />
            )}
            <div className="min-w-0">
              <p className="font-heading text-lg font-bold">
                {title}
                {elapsed && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground tabular-nums">
                    {elapsed}
                  </span>
                )}
              </p>
              <p className="text-sm text-muted-foreground">{body}</p>
            </div>
          </div>
          {active && (
            <p className="mt-5 flex items-center gap-2 text-sm">
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
              <span key={active.doing} className="animate-in duration-300 fade-in">
                {active.doing}
              </span>
            </p>
          )}
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              onClick={onShowPage}
            >
              Show the page
            </button>
          </div>
        </output>
      </div>
    </div>
  );
}
