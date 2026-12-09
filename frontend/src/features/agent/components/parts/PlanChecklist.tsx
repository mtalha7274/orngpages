import { ShimmerText } from '@/components/common/ShimmerText';
import type { PlanItem, StepData } from '@repo/shared/agent';
import {
  ChevronDown,
  Circle,
  CircleCheck,
  CircleMinus,
  ListTodo,
  LoaderCircle,
} from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { cn } from '@/lib/utils';
import { StepRow } from './StepRow';

interface PlanChecklistProps {
  items: PlanItem[];
  /** PLAN-MODE-PLAN PM1: the planner's plan for the owner: faded while it's written, then the outline's intro. */
  draft?: string;
  streaming: boolean;
  /** CHAT-PANEL-PLAN CP3.2: the changes each step made (rows with Show and Undo), by step id. */
  changes?: Map<string, StepData[]>;
  /** A finished plan folds to one line (older turns). */
  collapsible?: boolean;
  onRedoComposer?: (text: string) => void;
}

/** `**bold**` inside one line of the plan; nothing else of markdown is needed there. */
function inline(line: string): ReactNode {
  return line.split('**').map((part, index) =>
    // Odd pieces sat between a pair of `**`.
    // eslint-disable-next-line react/no-array-index-key -- pieces of one fixed line
    index % 2 === 1 ? <strong key={index}>{part}</strong> : <Fragment key={index}>{part}</Fragment>,
  );
}

function lines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*]\s+/, '').trim())
    .filter(Boolean);
}

/**
 * PM1: while the plan is being written. Its lines arrive faded, each fading in on its own; every line stays
 * readable (at most about 10, so nothing is clipped).
 */
function Planning({ draft }: { draft?: string }) {
  const written = draft ? lines(draft) : [];
  return (
    <div data-plan-card="live" className="flex w-full flex-col gap-2 px-1">
      <p className="flex items-center gap-2 text-sm font-medium">
        <ListTodo aria-hidden className="size-4 text-muted-foreground" />
        <ShimmerText>Planning your project…</ShimmerText>
      </p>
      {written.length > 0 && (
        <div
          aria-hidden
          className="flex flex-col pl-6 text-[13px] leading-relaxed text-muted-foreground/70"
        >
          {written.map((line, index) => (
            // Lines only ever append, so the index is a stable key and each new line fades in once.
            // eslint-disable-next-line react/no-array-index-key -- append-only list
            <p key={index} className="animate-in duration-700 fade-in">
              {inline(line)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function StatusIcon({ status }: { status: PlanItem['status'] }) {
  return (
    <span aria-hidden className="relative flex size-4 shrink-0 items-center justify-center">
      {status === 'done' ? (
        <CircleCheck key="done" className="size-4 animate-pop text-success" />
      ) : status === 'in_progress' ? (
        <LoaderCircle key="progress" className="size-3.5 animate-spin text-foreground" />
      ) : status === 'skipped' ? (
        <CircleMinus key="skipped" className="size-4 text-muted-foreground" />
      ) : (
        <Circle key="pending" className="size-4 text-pebble" />
      )}
    </span>
  );
}

/**
 * The plan (A8.3.2, CHAT-PANEL-PLAN CP1.1/CP3, PLAN-MODE-PLAN PM1): a plain outline in the conversation, like Bolt's,
 * with no card around it. While the planner writes, its words fade in under "Planning your project…"; once the steps
 * are known, the plan's first line introduces them and the rest folds under "Details". Steps tick as the work moves
 * from one to the next; a finished step opens to what it changed.
 */
export function PlanChecklist({
  items,
  draft,
  streaming,
  changes,
  collapsible,
  onRedoComposer,
}: PlanChecklistProps) {
  const done = items.filter((item) => item.status === 'done').length;
  const finished =
    items.length > 0 &&
    items.every((item) => item.status !== 'pending' && item.status !== 'in_progress');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const folded = Boolean(collapsible) && finished && !streaming && !expanded;

  if (items.length === 0) {
    return <Planning draft={draft} />;
  }

  const [intro, ...details] = draft ? lines(draft) : [];
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  return (
    <div
      data-plan-card={streaming ? 'live' : 'done'}
      className="flex w-full animate-in flex-col gap-3 duration-500 fade-in"
    >
      {intro && !folded && <p className="px-1 text-[0.9375rem] leading-relaxed">{inline(intro)}</p>}
      <div className="flex flex-col gap-2.5 px-1">
        <div className="flex items-center gap-2 text-sm">
          <ListTodo aria-hidden className="size-4 text-muted-foreground" />
          {folded ? (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => setExpanded(true)}
              className="flex flex-1 items-center gap-1.5 text-left font-medium"
            >
              Plan completed · {items.length} steps
              <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
            </button>
          ) : (
            <>
              <span className="font-medium">Plan</span>
              {details.length > 0 && (
                <button
                  type="button"
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen((value) => !value)}
                  className="flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-mist hover:text-foreground"
                >
                  Details
                  <ChevronDown
                    aria-hidden
                    className={cn('size-3.5 transition-transform', detailsOpen && 'rotate-180')}
                  />
                </button>
              )}
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                {finished && !streaming ? '' : `${done} of ${items.length}`}
              </span>
            </>
          )}
        </div>
        {detailsOpen && !folded && (
          <div className="ml-6 flex animate-in flex-col gap-1 border-l border-border pl-3 text-[13px] leading-relaxed text-muted-foreground duration-300 fade-in">
            {details.map((line) => (
              <p key={line}>{inline(line)}</p>
            ))}
          </div>
        )}
        {!folded && (
          <ol className="flex flex-col gap-2">
            {items.map((item) => {
              // Once the reply has finished, nothing is in progress any more.
              const status = !streaming && item.status === 'in_progress' ? 'pending' : item.status;
              const made = changes?.get(item.id) ?? [];
              const isOpen = open.has(item.id) && made.length > 0;
              return (
                <li key={item.id} className="flex flex-col gap-1">
                  <div className="flex items-start gap-2.5 text-sm leading-snug">
                    <span className="pt-0.5">
                      <StatusIcon status={status} />
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 transition-colors duration-500',
                        status === 'skipped' && 'text-muted-foreground line-through',
                        status === 'pending' && 'text-muted-foreground',
                      )}
                    >
                      {item.title}
                    </span>
                    <span className="sr-only">{status.replace('_', ' ')}</span>
                    {made.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={isOpen ? 'Hide what changed' : 'Show what changed'}
                        onClick={() => toggle(item.id)}
                        className="rounded-full p-0.5 text-muted-foreground hover:bg-mist"
                      >
                        <ChevronDown
                          aria-hidden
                          className={cn('size-3.5 transition-transform', isOpen && 'rotate-180')}
                        />
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className="ml-2 flex animate-in flex-col border-l border-border pl-4 text-[13px] duration-300 fade-in">
                      {made.map((step) => (
                        <StepRow
                          key={step.toolCallId}
                          step={step}
                          nested
                          onRedoComposer={onRedoComposer}
                        />
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {finished && !streaming && !folded && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <CircleCheck aria-hidden className="size-3.5 text-success" />
            Plan completed
          </p>
        )}
      </div>
    </div>
  );
}
