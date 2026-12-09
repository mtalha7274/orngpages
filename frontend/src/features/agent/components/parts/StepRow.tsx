import { ShimmerText } from '@/components/common/ShimmerText';
import type { StepData } from '@repo/shared/agent';
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleEllipsis,
  Eye,
  LoaderCircle,
  Undo2,
} from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { useLiveStore } from '../../live-store';
import { useUndoChangeSet } from '../../use-undo-change-set';

interface StepRowProps {
  step: StepData;
  onRedoComposer?: (text: string) => void;
  /** Under a plan step (PLAN-MODE-PLAN): the step's own tick says it's done, so the row shows no icon of its own. */
  nested?: boolean;
}

/**
 * One thing the AI did (A8.3.3), as one quiet line: a spinner and "Updating your headline…" while it runs, then
 * "✓ Changed hero headline" with Show and Undo, expandable to a before/after. Never a tool name or JSON.
 */
export function StepRow({ step, onRedoComposer, nested = false }: StepRowProps) {
  const { projectId = '' } = useParams();
  const { undo, redo, pending } = useUndoChangeSet(projectId);
  // Tracked locally too: the persisted part only picks up an Undo on the next history read.
  const [undone, setUndone] = useState(step.undone);
  const [expanded, setExpanded] = useState(false);
  const hasDetail = Boolean(step.before || step.after);

  if (step.status === 'running') {
    return (
      <div className="flex items-center gap-2 py-1 text-muted-foreground">
        <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
        <ShimmerText>{step.label}</ShimmerText>
      </div>
    );
  }

  if (step.status === 'failed') {
    return (
      <div className="flex items-start gap-2 py-1 text-destructive">
        <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span>
          <span className="font-medium">Couldn't finish that step.</span>{' '}
          <span className="text-destructive/80">{step.summary ?? 'Trying another way.'}</span>
        </span>
      </div>
    );
  }

  const handleUndo = async () => {
    if (!step.changeSetId) {
      return;
    }
    const result = await undo(step.changeSetId);
    if (result === 'ok') {
      setUndone(true);
    } else if (result === 'conflict') {
      toast.error('This was changed again later. Ask in the chat to change it back', {
        action: {
          label: 'Ask in chat',
          onClick: () => onRedoComposer?.('Please change it back: '),
        },
      });
    } else {
      toast.error("We couldn't undo that. Please try again.");
    }
  };

  const handleRedo = async () => {
    if (step.changeSetId && (await redo(step.changeSetId))) {
      setUndone(false);
    }
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 py-1">
        {undone ? (
          <Undo2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        ) : step.unverified ? (
          !nested && (
            <CircleDashed aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )
        ) : (
          !nested && <CircleCheck aria-hidden className="size-3.5 shrink-0 text-success" />
        )}
        <span
          className={cn(
            'min-w-0 flex-1 text-foreground/85',
            undone && 'text-muted-foreground line-through',
          )}
        >
          {step.summary ?? step.label.replace(/…$/, '')}
        </span>
        {step.changeSetId && step.affectedSectionIds.length > 0 && !undone && (
          <button
            type="button"
            className={ACTION}
            onClick={() => useLiveStore.getState().showSections(projectId, step.affectedSectionIds)}
          >
            <Eye aria-hidden className="size-3" />
            Show
          </button>
        )}
        {step.changeSetId && (
          <button
            type="button"
            className={ACTION}
            disabled={pending}
            onClick={() => void (undone ? handleRedo() : handleUndo())}
          >
            {!undone && <Undo2 aria-hidden className="size-3" />}
            {undone ? 'Redo' : 'Undo'}
          </button>
        )}
        {hasDetail && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide details' : 'Show what changed'}
            onClick={() => setExpanded((value) => !value)}
            className="rounded-full p-0.5 text-muted-foreground hover:bg-raised"
          >
            <ChevronDown
              aria-hidden
              className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
            />
          </button>
        )}
      </div>
      {expanded && hasDetail && (
        <div className="mb-1 ml-5.5 grid gap-1 rounded-lg bg-mist/60 px-2.5 py-2 leading-snug whitespace-pre-line">
          {step.before && (
            <p>
              <span className="mr-1 text-muted-foreground">Before</span>
              <span className="text-muted-foreground line-through decoration-muted-foreground/50">
                {step.before}
              </span>
            </p>
          )}
          {step.after && (
            <p>
              <span className="mr-1 text-muted-foreground">After</span>
              {step.after}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Show and Undo: small text actions, quiet until hovered. */
const ACTION =
  'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50';

/**
 * A run of steps between the reply's paragraphs, as one bordered row (like Bolt's "8 actions taken"): while the AI
 * works it shows the step running now; once done, "N actions taken", opened to the list. One finished step shows
 * itself, with its Show and Undo, in the same row.
 */
export function StepGroup({
  steps,
  streaming,
  onRedoComposer,
}: {
  steps: StepData[];
  streaming: boolean;
  onRedoComposer?: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // A finished reply has nothing running: a step whose tool never answered isn't shown spinning.
  steps = streaming ? steps : steps.filter((step) => step.status !== 'running');
  if (steps.length === 0) {
    return null;
  }
  const running = steps.findLast((step) => step.status === 'running');
  const done = steps.filter((step) => step.status === 'done').length;
  const box = 'w-full animate-pop rounded-xl border border-border/80 text-[13px]';

  if (steps.length === 1 && !running) {
    return (
      <div className={cn(box, 'px-3 py-1')}>
        <StepRow step={steps[0]!} onRedoComposer={onRedoComposer} />
      </div>
    );
  }

  return (
    <div className={box}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left"
      >
        {running && streaming ? (
          <LoaderCircle
            aria-hidden
            className="size-4 shrink-0 animate-spin text-muted-foreground"
          />
        ) : (
          <CircleEllipsis aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">
          {running && streaming ? (
            <ShimmerText>{running.label}</ShimmerText>
          ) : (
            `${done} change${done === 1 ? '' : 's'}`
          )}
        </span>
        {running && streaming && done > 0 && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{done} done</span>
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && (
        <div className="flex flex-col border-t border-border/60 px-3 py-1.5">
          {steps.map((step) => (
            <StepRow key={step.toolCallId} step={step} onRedoComposer={onRedoComposer} />
          ))}
        </div>
      )}
    </div>
  );
}
