import { REVERT_MANY_MAX } from '@repo/shared';
import {
  cardLines,
  cardPicture,
  cardSentence,
  cardSpan,
  cardVersions,
  FILE_TOOLS,
  hostForClient,
  type LogEntryDto,
  stepFiles,
  stepLineText,
  stepsOf,
} from '@repo/shared/mcp';
import { Eye } from 'lucide-react';
import { type TransitionEvent, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ShimmerText } from '@/components/common/ShimmerText';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MarkdownText } from '@/features/agent/components/MarkdownText';
import { useLiveStore } from '@/features/agent/live-store';
import { AppLogo } from '@/features/mcp/AppLogo';
import { cn } from '@/lib/utils';

/** The card's saved changes not undone yet, newest first, as many as one Undo takes. */
export function undoableVersions(
  entries: readonly LogEntryDto[],
  undone: ReadonlySet<string>,
): string[] {
  return cardVersions(entries)
    .filter((id) => !undone.has(id))
    .toReversed()
    .slice(0, REVERT_MANY_MAX);
}

/** Where "Show on page" goes: the picture's page, else the page that changed last; and the sections it changed. */
export function showTarget(
  entries: readonly LogEntryDto[],
): { path: string; sections: string[] } | null {
  const steps = entries.flatMap(stepsOf).filter((step) => FILE_TOOLS.has(step.tool));
  const sections = [...new Set(steps.flatMap((step) => step.changes?.sections ?? []))];
  const picture = cardPicture(entries);
  if (picture) return { path: picture.path, sections };
  for (const step of steps.toReversed()) {
    const pages = [...(step.changes?.added ?? []), ...(step.changes?.pages ?? [])];
    const path = pages.map((page) => page.path).findLast((candidate) => !candidate.includes(':'));
    if (path) return { path, sections };
  }
  return sections.length > 0 ? { path: '/', sections } : null;
}

/** "10:42", or "6 Dec, 10:42" on another day. */
function timeText(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === now.toDateString()
    ? time
    : `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * A reply cut to three lines that opens to its full length and closes again, both animated (you, 2026-12-07). A cut
 * with "…" can't be animated, so the height is: from the cut's height to the whole text's, and back; the "…" returns
 * once it has closed. At once with reduced motion.
 */
/** The card's links (See more, Show on page, Undo, Redo): bold, the text's colour, underlined (you, 2026-12-17). */
const LINK =
  'font-semibold whitespace-nowrap text-foreground underline decoration-foreground/40 underline-offset-2 transition-colors duration-200 hover:decoration-foreground motion-reduce:transition-none disabled:opacity-50';

/** Two frames on: the browser has laid out the height it animates from. */
function nextFrame(work: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(work));
}

function useReplyMore() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [clamped, setClamped] = useState(true);
  const [maxHeight, setMaxHeight] = useState<string>();
  const cut = useRef(0);
  const toggle = () => {
    const element = ref.current;
    if (!element) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMore(!more);
      setClamped(more);
      return;
    }
    if (!more) {
      cut.current = element.offsetHeight;
      setMaxHeight(`${cut.current}px`);
      setClamped(false);
      setMore(true);
      nextFrame(() => setMaxHeight(`${element.scrollHeight}px`));
    } else {
      setMaxHeight(`${element.offsetHeight}px`);
      setMore(false);
      nextFrame(() => setMaxHeight(`${cut.current}px`));
    }
  };
  const onTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    setMaxHeight(undefined);
    if (!more) setClamped(true);
  };
  return { ref, more, clamped, toggle, maxHeight, onTransitionEnd };
}

/**
 * MCP-FIRST-PLAN MF11.9: one app's stretch of work as a card: who and when, Undo for all of it, a picture of the
 * changed page, what changed in plain words, its reply when it posted one, and the details a click away.
 */
export function ChangeCard({
  projectId,
  entries,
  reply,
  latest,
  working = false,
  undone,
  onUndoCard,
  onRedoCard,
  onUndoOne,
  onRedoOne,
  undoing,
}: {
  projectId: string;
  entries: LogEntryDto[];
  /** The app's message right after this work: its report on it. */
  reply?: LogEntryDto;
  /** Nothing after it yet: its latest note on where it is stays in view. */
  latest: boolean;
  /** The app is at work on it now. */
  working?: boolean;
  undone: ReadonlySet<string>;
  onUndoCard: (versionIds: string[]) => Promise<void>;
  /** Puts the card's undone saves back, oldest first. */
  onRedoCard: (versionIds: string[]) => Promise<void>;
  onUndoOne: (versionId: string) => Promise<void>;
  onRedoOne: (versionId: string) => Promise<void>;
  undoing: boolean;
}) {
  // The details unfold when opened and fold away before they go (the connect card's pattern, you, 2026-12-07).
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const expanded = open && !closing;
  const toggleDetails = () => {
    if (!open) setOpen(true);
    else if (closing) setClosing(false);
    // No transition to wait for when motion is reduced.
    else if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setOpen(false);
    else setClosing(true);
  };
  // You, 2026-12-06: Undo asks first (the whole card, or one save from the details).
  const [confirming, setConfirming] = useState<{ card: true } | { versionId: string } | null>(null);
  const { ref: replyRef, ...replyMore } = useReplyMore();
  // You, 2026-12-17: the square picture opens big in a popup; "Show on page" is there.
  const [zoomed, setZoomed] = useState(false);
  const app = entries[0]!.clientName ?? 'Your AI';
  // TEAMS-PLAN TM1.2: the AI of someone the project is shared with.
  const person = entries[0]!.actorName;
  const lines = cardLines(entries);
  // A picture whose file is gone (replaced by a newer one moments ago) is left out, never shown broken; the newer
  // one arrives with the log's next refresh.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const stored = cardPicture(entries);
  const picture = stored && stored.url !== brokenUrl ? stored : null;
  const target = showTarget(entries);
  const changed = entries
    .flatMap(stepsOf)
    .some((step) => FILE_TOOLS.has(step.tool) && step.versionId);
  const toUndo = undoableVersions(entries, undone);
  const toRedo = cardVersions(entries).filter((id) => undone.has(id));
  const span = cardSpan(entries);
  const progress = entries.filter((entry) => entry.kind === 'PROGRESS');
  const lastNote = latest && !reply ? progress.at(-1) : undefined;
  const show = () => {
    if (target) useLiveStore.getState().showSections(projectId, target.sections, target.path);
  };
  // 2026-12-08 (you: "more human readable"): sentences, not a list of parts; the time is in the header.
  const summary = cardSentence(entries);
  // A short reply shows whole, like the chat's; a long one opens from six lines.
  const longReply = Boolean(reply && reply.text.length > 600);

  const details = open && (
    <div
      inert={closing || undefined}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
        'starting:grid-rows-[0fr] starting:opacity-0',
        closing ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
      )}
      onTransitionEnd={(event) => {
        if (closing && event.target === event.currentTarget) {
          setOpen(false);
          setClosing(false);
        }
      }}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="mt-2 ml-[7px] border-l border-separator pl-3 text-xs text-muted-foreground">
          <ul className="flex flex-col gap-1.5">
            {lines.map((line, index) => {
              // You, 2026-12-08: the newest line shines too while the app works on it.
              const current = working && index === lines.length - 1;
              if (line.type === 'progress') {
                const note = <MarkdownText text={line.entry.text} />;
                return (
                  <li key={line.key} className="[&_p]:my-0">
                    {current ? (
                      <ShimmerText slow block>
                        {note}
                      </ShimmerText>
                    ) : (
                      note
                    )}
                  </li>
                );
              }
              const { step } = line;
              return (
                <li key={line.key} className="flex items-start justify-between gap-3">
                  <span className="min-w-0" title={stepFiles(step) || undefined}>
                    {current ? (
                      <ShimmerText slow>{stepLineText(line)}</ShimmerText>
                    ) : (
                      stepLineText(line)
                    )}
                  </span>
                  {step.versionId &&
                    (undone.has(step.versionId) ? (
                      <button
                        type="button"
                        className="shrink-0 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
                        disabled={undoing}
                        onClick={() => void onRedoOne(step.versionId!)}
                      >
                        Redo
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="shrink-0 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
                        disabled={undoing}
                        onClick={() => setConfirming({ versionId: step.versionId! })}
                      >
                        Undo
                      </button>
                    ))}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );

  // YOUR-AI-PLAN YA3.2: like the chat: the app's reply in full under its name, then what it changed as one compact
  // row: a square picture (opens big), the words, and "See more" inline for the steps (you, 2026-12-17).
  const seeMore = (
    <button type="button" className={LINK} aria-expanded={expanded} onClick={toggleDetails}>
      {expanded ? 'See less' : 'See more'}
    </button>
  );
  const showOnPage = target && !picture && (
    <button type="button" className={cn('inline-flex items-center gap-1', LINK)} onClick={show}>
      <Eye aria-hidden className="size-3.5" />
      Show on page
    </button>
  );
  const row = (picture || summary || working || lastNote || target) && (
    <div className="mt-2 flex animate-in gap-3 rounded-lg border border-separator bg-card/40 p-2 duration-300 fade-in motion-reduce:animate-none">
      {picture && (
        <button
          type="button"
          aria-label="See the page bigger"
          className="block size-16 shrink-0 self-start overflow-hidden rounded-md border border-separator transition-opacity duration-200 hover:opacity-90 motion-reduce:transition-none"
          onClick={() => setZoomed(true)}
        >
          <img
            src={picture.url}
            alt={`The page after ${app}'s changes`}
            loading="lazy"
            onError={() => setBrokenUrl(picture.url)}
            className="size-full object-cover object-top"
          />
        </button>
      )}
      <div className="min-w-0 flex-1 self-center">
        <p className="text-sm">
          {summary ? (
            working ? (
              <ShimmerText slow>{summary}</ShimmerText>
            ) : (
              summary
            )
          ) : (
            working && <ShimmerText slow>Working</ShimmerText>
          )}{' '}
          {seeMore}
          {showOnPage && <> · {showOnPage}</>}
        </p>
        {lastNote && !expanded && (
          <div className="mt-1 text-sm [&_p]:my-0">
            {working ? (
              <ShimmerText slow block>
                <MarkdownText text={lastNote.text} />
              </ShimmerText>
            ) : (
              <MarkdownText text={lastNote.text} />
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <article aria-label={`${app}'s changes`} aria-busy={working || undefined} className="text-sm">
      {reply && (
        <>
          <div
            ref={replyRef}
            data-reply
            style={{ maxHeight: replyMore.maxHeight }}
            onTransitionEnd={replyMore.onTransitionEnd}
            className={cn(
              'overflow-hidden text-sm transition-[max-height] duration-300 ease-out motion-reduce:transition-none [&_p]:my-1',
              longReply && replyMore.clamped && 'line-clamp-6',
            )}
          >
            <MarkdownText text={reply.text} />
          </div>
          {longReply && (
            <button
              type="button"
              className="mt-0.5 text-xs text-muted-foreground hover:text-foreground"
              aria-expanded={replyMore.more}
              onClick={replyMore.toggle}
            >
              {replyMore.more ? 'Less' : 'More'}
            </button>
          )}
        </>
      )}
      {row}
      {details}
      {/* Who and when, then Undo or Redo as links right after the time (you, 2026-12-17). */}
      <footer className="mt-1.5 flex items-center gap-2">
        <AppLogo host={hostForClient(app) ?? { id: 'generic', name: app }} className="size-4" />
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{app}</span>
          {person && <span>({person})</span>}
          <span aria-hidden>·</span>
          <span>{timeText(entries[0]!.createdAt)}</span>
          {span && (
            <>
              <span aria-hidden>·</span>
              <span>{span}</span>
            </>
          )}
          {changed && toUndo.length === 0 && (
            <>
              <span aria-hidden>·</span>
              <span>Undone</span>
            </>
          )}
          {changed && toRedo.length > 0 && (
            <>
              <span aria-hidden>·</span>
              <button
                type="button"
                className={LINK}
                disabled={undoing || working}
                onClick={() => void onRedoCard(toRedo)}
              >
                Redo
              </button>
            </>
          )}
          {changed && toUndo.length > 0 && (
            <>
              <span aria-hidden>·</span>
              <button
                type="button"
                className={LINK}
                disabled={undoing || working}
                onClick={() => setConfirming({ card: true })}
              >
                Undo
              </button>
            </>
          )}
        </p>
      </footer>
      {picture && (
        <Dialog open={zoomed} onOpenChange={setZoomed}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>The page after {app}&apos;s changes</DialogTitle>
              <DialogDescription>{timeText(entries[0]!.createdAt)}</DialogDescription>
            </DialogHeader>
            <img
              src={picture.url}
              alt={`The page after ${app}'s changes`}
              className="max-h-[70vh] w-full animate-in rounded-lg border border-separator object-contain object-top duration-200 fade-in motion-reduce:animate-none"
            />
            {target && (
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setZoomed(false);
                    show();
                  }}
                >
                  <Eye aria-hidden className="size-4" />
                  Show on page
                </Button>
              </DialogFooter>
            )}
          </DialogContent>
        </Dialog>
      )}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(next) => {
          if (!next) setConfirming(null);
        }}
        title={
          confirming !== null && 'card' in confirming
            ? `Undo ${app}'s changes?`
            : 'Undo this change?'
        }
        description={
          confirming !== null && 'card' in confirming
            ? `The site goes back to how it was before ${toUndo.length === 1 ? 'this change' : `these ${toUndo.length} changes`}. Records and settings stay as they are. You can redo it afterwards.`
            : 'The site goes back to how it was before this change. Records and settings stay as they are. You can redo it afterwards.'
        }
        confirmLabel="Undo"
        destructive
        onConfirm={() =>
          !confirming
            ? undefined
            : 'card' in confirming
              ? onUndoCard(toUndo)
              : onUndoOne(confirming.versionId)
        }
      />
    </article>
  );
}
