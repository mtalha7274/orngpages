import type { DetailsFormData } from '@repo/shared/agent';
import type { SecretRequestData } from '@repo/shared/app';
import {
  groupEntries,
  hostForClient,
  type LogAttachmentDto,
  type LogItem,
  type LogRef,
  type OwnerMessageData,
  spanText,
  type LogCard,
  type LogEntryDto,
  type LogPageDto,
  type LogWorking,
  workingState,
} from '@repo/shared/mcp';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, FileText, Globe, Plus, Undo2 } from 'lucide-react';
import { ApprovalAsk } from '@/features/backend/ApprovalAsk';
import { can } from '@/features/projects/access';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { ShimmerText } from '@/components/common/ShimmerText';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DetailsDock } from '@/features/agent/components/DetailsDock';
import { MarkdownText } from '@/features/agent/components/MarkdownText';
import { useLiveStore } from '@/features/agent/live-store';
import { SecretAsk } from '@/features/agent/components/SecretRequestCard';
import { useUndoChangeSet } from '@/features/agent/use-undo-change-set';
import { saveSecret, secretsKey } from '@/features/app/api';
import { AppLogo } from '@/features/mcp/AppLogo';
import { downloadDataFile } from '@/features/data-export/api';
import { projectQuery } from '@/features/projects/api';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  answerLogDetails,
  answerLogSecret,
  logDownloadPath,
  olderLog,
  projectLogQuery,
  redoMany,
  revertMany,
  undoMemberPublish,
  withdrawLogMessage,
} from './api';
import { ChangeCard } from './ChangeCard';
import { MessageAttachments } from './LogAttachments';
import { RefChip } from './LogComposer';

export { groupEntries, spanText };

/** The app the owner is most likely using now: the one used last, else the newest connection. */
export function currentApp(page: Pick<LogPageDto, 'connections'> | undefined): string | null {
  return page?.connections[0]?.clientName ?? null;
}

/** The connected apps' names, each once (one app can be connected twice). */
function appNames(page: Pick<LogPageDto, 'connections'> | undefined): string[] {
  return [...new Set(page?.connections.map((connection) => connection.clientName))];
}

/** An app's logo by its name: ours for the apps we know, a plain code mark for the rest. */
function ClientLogo({ name, className }: { name: string; className?: string }) {
  return <AppLogo host={hostForClient(name) ?? { id: 'generic', name }} className={className} />;
}

/** Re-renders every `ms` while `on` (a clock for "working for 4m"). */
function useTick(ms: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms, on]);
  return now;
}

function openCard(entries: readonly LogEntryDto[]): { entry: LogEntryDto; card: LogCard } | null {
  for (const entry of entries) {
    if (entry.kind !== 'CARD') continue;
    const card = entry.data as unknown as LogCard;
    if (card.answer == null) return { entry, card };
  }
  return null;
}

/** YA3.5: a read message with no reply and no change from the app after this long says its answer is in the app. */
const ANSWERED_ELSEWHERE_MS = 5 * 60_000;

function Waiting({
  entry,
  message,
  copy,
}: {
  entry: LogEntryDto;
  message?: OwnerMessageView;
  /** The message's copy icon, at the end of the line. */
  copy: ReactNode;
}) {
  if (entry.readAt) {
    return (
      <>
        <p className="mt-1 flex items-center justify-end gap-1 text-xs text-muted-foreground">
          <Check aria-hidden className="size-3" /> Read by {entry.readBy ?? 'your AI'}
          {copy}
        </p>
        {message?.answeredElsewhere && (
          <p className="mt-0.5 text-right text-xs text-muted-foreground">
            {entry.readBy ?? 'Your AI'} read this. Its answer is in {entry.readBy ?? 'your AI'}.
          </p>
        )}
      </>
    );
  }
  // You, 2026-12-17: queued, then two links: Send now (the popup with the line to paste, no app lets us start it) and
  // Withdraw (YA1.6, while no AI has read it).
  const link =
    'font-semibold text-foreground underline decoration-foreground/40 underline-offset-2 transition-colors duration-200 hover:decoration-foreground disabled:opacity-50 motion-reduce:transition-none';
  return (
    <p className="mt-1 flex flex-wrap items-center justify-end gap-x-1.5 text-xs text-muted-foreground">
      {/* Just "Queued" (you, 2026-12-17): any of the owner's AIs may pick it up. */}
      <span>Queued</span>
      {message?.onSendNow && (
        <>
          <span aria-hidden>·</span>
          <button type="button" className={link} onClick={message.onSendNow}>
            Send now
          </button>
        </>
      )}
      {message?.onWithdraw && (
        <>
          <span aria-hidden>·</span>
          <button
            type="button"
            className={link}
            disabled={message.withdrawing}
            onClick={message.onWithdraw}
          >
            Withdraw
          </button>
        </>
      )}
      {copy}
    </p>
  );
}

/** YA3.5: what an owner message shows beyond its words: what it points at, its files, and what can be done with it. */
export interface OwnerMessageView {
  projectId: string;
  attachments: readonly LogAttachmentDto[];
  /** May add a sent image to the site's images (the edit right). */
  canSave: boolean;
  /** Read, with nothing from the app since, for a while: its answer is in the app's own chat. */
  answeredElsewhere: boolean;
  onWithdraw?: () => void;
  withdrawing?: boolean;
  /** Opens the popup with the line that has the AI read it now. */
  onSendNow?: () => void;
}

/** The owner's words: written here, or asked in the app's own chat and posted by it (a request). */
function OwnerBubble({ entry, message }: { entry: LogEntryDto; message?: OwnerMessageView }) {
  const data = entry.data as OwnerMessageData;
  const refs: LogRef[] = data.refs ?? [];
  const withdrawn = Boolean(data.withdrawnAt);
  // You, 2026-12-17: every message of the owner's can be copied, from the end of its line.
  const copy = <CopyButton value={entry.text} label="Copy message" iconOnly />;
  return (
    <div className="flex flex-col items-end">
      {refs.length > 0 && (
        <div className="mb-1 flex max-w-[85%] flex-wrap justify-end gap-1">
          {refs.map((logRef) => (
            <RefChip key={JSON.stringify(logRef)} logRef={logRef} />
          ))}
        </div>
      )}
      <div
        className={cn(
          'max-w-[85%] rounded-2xl bg-muted px-3 py-2 text-sm whitespace-pre-wrap transition-opacity duration-300 motion-reduce:transition-none',
          withdrawn && 'opacity-60',
        )}
      >
        {entry.text}
      </div>
      {message && (
        <MessageAttachments
          projectId={message.projectId}
          attachments={message.attachments}
          canSave={message.canSave && !withdrawn}
        />
      )}
      {entry.actorName && (
        // TEAMS-PLAN TM3: written by someone the project is shared with.
        <p className="mt-1 text-xs text-muted-foreground">{entry.actorName}</p>
      )}
      {entry.kind === 'REQUEST' ? (
        <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          In {entry.clientName ?? 'your AI'}
          {copy}
        </p>
      ) : withdrawn ? (
        <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          Withdrawn
          {copy}
        </p>
      ) : (
        <Waiting entry={entry} message={message} copy={copy} />
      )}
    </div>
  );
}

function NoteRow({ entry }: { entry: LogEntryDto }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-1 text-xs text-muted-foreground">
      <button
        type="button"
        className="flex items-center gap-1.5 text-left hover:text-foreground"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <FileText aria-hidden className="size-3.5" />
        Handoff note from {entry.clientName ?? 'your AI'}
        {entry.actorName && ` (${entry.actorName})`}
      </button>
      {open && (
        <div className="mt-2 rounded-lg border border-separator px-3 py-2 text-sm text-foreground">
          <MarkdownText text={entry.text} />
        </div>
      )}
    </div>
  );
}

/** TEAMS-PLAN TM7: what a member's publish card needs from the panel. */
export interface PublishUndo {
  /** The owner sees Undo; members see the card only. */
  owner: boolean;
  /** The live deployment now: Undo shows only while the member's version is the one live. */
  liveDeploymentId: string | null;
  pending: boolean;
  onUndo: (deploymentId: string) => void;
}

/** TEAMS-PLAN TM7 (§9 S9): someone the project is shared with published; the owner can put back what was live. */
function MemberPublishRow({ entry, publish }: { entry: LogEntryDto; publish?: PublishUndo }) {
  const { deploymentId } = entry.data as { deploymentId?: string };
  const canUndo =
    Boolean(publish?.owner) && Boolean(deploymentId) && deploymentId === publish?.liveDeploymentId;
  return (
    <div className="flex min-h-8 items-center gap-2 px-1 text-sm text-muted-foreground">
      <Globe aria-hidden className="size-3.5 shrink-0" />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-foreground">{entry.actorName ?? 'A member'}</span>{' '}
        published the site
      </p>
      {canUndo && publish && deploymentId && (
        <Button
          size="sm"
          variant="outline"
          className="transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0"
          disabled={publish.pending}
          title="Put back the version that was live before"
          onClick={() => publish.onUndo(deploymentId)}
        >
          <Undo2 aria-hidden className="size-3.5" />
          Undo
        </Button>
      )}
    </div>
  );
}

/** One entry, by who wrote it. App text is the app's; the owner's own words show as theirs. */
export function LogEntryView({
  entry,
  publish,
  message,
}: {
  entry: LogEntryDto;
  publish?: PublishUndo;
  /** YA3.5: an owner message's references, files and actions. */
  message?: OwnerMessageView;
}) {
  if (entry.kind === 'NOTE') return <NoteRow entry={entry} />;
  if (entry.author === 'SYSTEM' && entry.data.memberChange === 'publish') {
    return <MemberPublishRow entry={entry} publish={publish} />;
  }
  if (entry.author === 'SYSTEM' && typeof entry.data.publishUndone === 'string') {
    return (
      <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
        <Undo2 aria-hidden className="size-3.5 shrink-0" />
        {publish?.owner ? 'You' : 'The owner'} put back the version that was live before.
      </p>
    );
  }
  if (entry.author === 'OWNER' || entry.kind === 'REQUEST') {
    return <OwnerBubble entry={entry} message={message} />;
  }
  if (entry.kind === 'CARD') {
    const card = entry.data as unknown as LogCard;
    return (
      <p className="px-1 text-sm text-muted-foreground">
        {entry.clientName ?? 'Your AI'}
        {entry.actorName && ` (${entry.actorName})`} asked:{' '}
        <span className="font-medium text-foreground">
          {card.card === 'secret' ? card.name : card.title}
        </span>
        {card.answer === 'saved' && ' · Answered'}
        {card.answer === 'skipped' && ' · Skipped'}
        {card.answer === 'approved' && ' · You said yes'}
        {card.answer === 'declined' && ' · You said no'}
        {card.answer === 'expired' && ' · Not answered in time'}
      </p>
    );
  }
  return (
    <div className="text-sm">
      <p className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        {entry.clientName && <ClientLogo name={entry.clientName} className="size-3.5" />}
        {entry.clientName
          ? `${entry.clientName}${entry.actorName ? ` (${entry.actorName})` : ''}`
          : (entry.actorName ?? 'Your AI')}
        {entry.author === 'SYSTEM' && ' · note'}
      </p>
      <MarkdownText text={entry.text} />
    </div>
  );
}

/** MF4.9, MF4.14: one app at work now. */
function AgentStatus({ working, now }: { working: LogWorking; now: number }) {
  const name = <span className="font-medium text-foreground">{working.clientName}</span>;
  const span = spanText(now - Date.parse(working.since));
  return (
    <li className="flex items-center gap-2">
      <ClientLogo name={working.clientName} className="size-4" />
      <span className="min-w-0 truncate">
        {name}{' '}
        <ShimmerText slow>
          is working · {working.doing}
          {span && ` · ${span}`}
        </ShimmerText>
      </span>
    </li>
  );
}

/**
 * MF4.14: every app at work on the project now, each on its own line with its logo, at the bottom where the owner
 * looks. Nothing when none is: an app gone quiet isn't shown (you, 2026-12-06: no "was last active" line; its card
 * says what it did and when).
 */
function AgentsAtWork({ working, now }: { working: readonly LogWorking[]; now: number }) {
  const active = working.filter((entry) => workingState(entry, now) === 'working');
  if (active.length === 0) return null;
  return (
    <ul
      aria-label="At work"
      className="flex flex-col gap-1.5 border-t border-separator px-4 py-2.5 text-xs text-muted-foreground"
    >
      {active.map((entry) => (
        <AgentStatus key={`${entry.clientName}-${entry.since}`} working={entry} now={now} />
      ))}
    </ul>
  );
}

/**
 * MCP-FIRST-PLAN MF4.6: the project's shared log with the owner's AI, where the chat was. What the AI says and does
 * shows live, each app under its own logo (MF4.14); the owner answers its questions, undoes a change and downloads
 * the whole log. They talk to their AI in its own chat: the log takes no messages.
 */
export function ProjectLogPanel({
  projectId,
  lead,
  another,
  anotherOpen = false,
  onToggleAnother,
  composer,
  menu,
  onSendNow,
}: {
  projectId: string;
  /** Shown above the log and scrolled with it (the connect card), so who is at work always stays in view. */
  lead?: ReactNode;
  /** MF3.9: the card for one more app, unfolding under the top bar. */
  another?: ReactNode;
  /** Whether that card is open: the top bar's "+" turns into a cross that closes it. */
  anotherOpen?: boolean;
  /** "Connect another AI" in the top bar (left out while the first connect card shows). */
  onToggleAnother?: () => void;
  /** YA3.3: the message field at the bottom, under an open question. */
  composer?: ReactNode;
  /** The top bar's menu. */
  menu?: ReactNode;
  /** YA4: "Send now" on a queued message of the viewer's own opens the line to paste into their AI. */
  onSendNow?: () => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery(projectLogQuery(projectId));
  const [older, setOlder] = useState<LogEntryDto[]>([]);
  const [olderBefore, setOlderBefore] = useState<string | null | undefined>(undefined);
  // MF4.9: each app's newest work line shimmers while it's at work on it.
  const working = query.data?.working ?? [];
  // Every 15 s while an app works; every minute otherwise (YA3.5's "its answer is in the app" line).
  const tick = useTick(working.length > 0 ? 15_000 : 60_000, true);
  const busy = new Set(
    working
      .filter((entry) => workingState(entry, tick) === 'working')
      .map((entry) => entry.clientName),
  );
  // Like a chat: opens at the newest entry, and follows new ones while the owner is at the bottom.
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  // You, 2026-12-17: what the owner opens (See more, More, a fold) pushes what's below it down, never the text above
  // up: a click inside pauses the follow until something new arrives. A layout effect, so the pause is lifted before
  // the observer sees the new entry.
  const newest = query.data?.entries.at(-1)?.id ?? '';
  const shown = useRef(newest);
  const heldAt = useRef<string | null>(null);
  useLayoutEffect(() => {
    shown.current = newest;
  }, [newest]);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return undefined;
    const follow = () => {
      const held = heldAt.current === shown.current;
      if (atBottom.current && !held) element.scrollTop = element.scrollHeight;
    };
    follow();
    const observer = new MutationObserver(follow);
    observer.observe(element, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);
  const { undo, redo, pending: undoing } = useUndoChangeSet(projectId);
  const [cardUndoing, setCardUndoing] = useState(false);
  // A new connection shows here at once (MF3.3's card moves on by itself too).
  useServerEvent('mcp.connection.updated', () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
  // TEAMS-PLAN TM7: a publish (anyone's) changes which publish card can still be undone.
  useServerEvent('deployment.updated', (event) => {
    if (event.projectId === projectId && event.status === 'LIVE') void refresh();
  });
  const project = useQuery(projectQuery(projectId));
  const [publishUndoing, setPublishUndoing] = useState(false);
  const undoPublish = async (deploymentId: string) => {
    setPublishUndoing(true);
    try {
      await undoMemberPublish(projectId, deploymentId);
      toast.success('The version that was live before is back.');
      void queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) });
    } catch (error) {
      toast.error(isApiError(error) ? error.message : 'That didn’t work. Please try again.');
    } finally {
      setPublishUndoing(false);
      await refresh();
    }
  };

  // YA1.6: taking back a message no AI has read yet.
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const withdraw = async (entryId: string) => {
    setWithdrawing(entryId);
    try {
      await withdrawLogMessage(projectId, entryId);
      toast.success('Withdrawn');
    } catch (error) {
      toast.error(
        isApiError(error) && error.status === 409
          ? 'Your AI already read it.'
          : isApiError(error) && error.status === 404
            ? 'Only the person who wrote it can withdraw it.'
            : "That didn't work. Please try again.",
      );
    } finally {
      setWithdrawing(null);
      await refresh();
    }
  };

  if (query.isError) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          className="min-h-0 flex-1 overflow-y-auto"
          onClickCapture={() => {
            heldAt.current = shown.current;
          }}
          onScroll={(event) => {
            const element = event.currentTarget;
            atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          }}
        >
          {lead}
          <div className="p-3">
            <InlineError message="The log didn't load." onRetry={() => void query.refetch()} />
          </div>
        </div>
        {/* The owner can still write while the log is down (YA3.3). */}
        {composer}
      </div>
    );
  }
  const page = query.data;
  const undone = new Set(page?.undone ?? []);
  const entries = [...older, ...(page?.entries ?? [])];
  const app = currentApp(page);
  const names = appNames(page);
  const before = olderBefore === undefined ? (page?.before ?? null) : olderBefore;
  const asking = openCard(entries);
  const publish: PublishUndo = {
    owner: Boolean(project.data) && !project.data?.access,
    liveDeploymentId: page?.liveDeploymentId ?? null,
    pending: publishUndoing,
    onUndo: (deploymentId) => void undoPublish(deploymentId),
  };
  const attachmentsOf = new Map<string, LogAttachmentDto[]>();
  for (const attachment of page?.attachments ?? []) {
    if (!attachment.entryId) continue;
    attachmentsOf.set(attachment.entryId, [
      ...(attachmentsOf.get(attachment.entryId) ?? []),
      attachment,
    ]);
  }
  const owner = Boolean(project.data) && !project.data?.access;
  const canSave = project.data ? can(project.data, 'edit') : false;
  const canWrite = project.data ? can(project.data, 'chat') : false;
  const messageView = (entry: LogEntryDto): OwnerMessageView | undefined => {
    if (entry.author !== 'OWNER' || entry.kind !== 'MESSAGE') return undefined;
    const readAt = entry.readAt ? Date.parse(entry.readAt) : null;
    const answeredElsewhere =
      readAt !== null &&
      tick - readAt > ANSWERED_ELSEWHERE_MS &&
      !entries.some((other) => other.author === 'APP' && Date.parse(other.createdAt) > readAt);
    return {
      projectId,
      attachments: attachmentsOf.get(entry.id) ?? [],
      canSave,
      answeredElsewhere,
      // The writer or the owner (the server decides; a member sees it on their own words).
      onWithdraw:
        canWrite && !entry.readAt && (owner || Boolean(entry.actorName))
          ? () => void withdraw(entry.id)
          : undefined,
      withdrawing: withdrawing === entry.id,
      // Their own words only: a member's message is for that member's AI (YA0.7).
      onSendNow:
        onSendNow &&
        canWrite &&
        !entry.readAt &&
        (owner ? !entry.actorName : Boolean(entry.actorName))
          ? onSendNow
          : undefined,
    };
  };
  // With the connect card above and nothing in the log yet, the card says it all (connected or not).
  const quiet = Boolean(lead) && entries.length === 0 && !before;

  const loadOlder = async () => {
    if (!before) return;
    const more = await olderLog(projectId, before);
    setOlder((current) => [...more.entries, ...current]);
    setOlderBefore(more.before);
  };

  const afterUndo = () => {
    void refresh();
    void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
  };

  const handleUndo = async (versionId: string) => {
    const result = await undo(versionId);
    if (result === 'ok') {
      toast.success('Undone');
      afterUndo();
    } else if (result === 'conflict')
      toast.error('A later change touched the same files, so it can’t be undone here.');
    else toast.error("That didn't undo. Please try again.");
  };

  const handleRedo = async (versionId: string) => {
    if (await redo(versionId)) {
      toast.success('Redone');
      afterUndo();
    } else {
      toast.error('A later change touched the same files, so it can’t be redone here.');
    }
  };

  /** A card's Redo: its undone saves back, oldest first; it says plainly where it had to stop. */
  const redoCard = async (versionIds: string[]) => {
    setCardUndoing(true);
    try {
      const result = await redoMany(projectId, versionIds);
      for (const id of result.redone)
        useLiveStore.getState().markChangeSetUndone(projectId, id, false);
      if (!result.stopped) toast.success('Redone');
      else if (result.redone.length === 0) toast.error(result.stopped.message);
      else
        toast.error(
          `Redid ${result.redone.length} of ${versionIds.length} changes. ${result.stopped.message}`,
        );
      afterUndo();
    } catch (error) {
      toast.error(isApiError(error) ? error.message : "That didn't redo. Please try again.");
    } finally {
      setCardUndoing(false);
    }
  };

  /** MF11.8: a card's Undo: all its saves, newest first; it says plainly where it had to stop. */
  const undoCard = async (versionIds: string[]) => {
    setCardUndoing(true);
    try {
      const result = await revertMany(projectId, versionIds);
      for (const id of result.undone)
        useLiveStore.getState().markChangeSetUndone(projectId, id, true);
      if (!result.stopped) toast.success('Undone');
      else if (result.undone.length === 0) toast.error(result.stopped.message);
      else
        toast.error(
          `Undid ${result.undone.length} of ${versionIds.length} changes. ${result.stopped.message}`,
        );
      afterUndo();
    } catch (error) {
      toast.error(isApiError(error) ? error.message : "That didn't undo. Please try again.");
    } finally {
      setCardUndoing(false);
    }
  };

  const answerDetails = (entryId: string, answers: (string | null)[] | null) =>
    answerLogDetails(projectId, entryId, answers ? { answers } : { skip: true })
      .then(refresh)
      .catch((error: unknown) =>
        toast.error(isApiError(error) ? error.message : "That didn't save. Please try again."),
      );

  const saveSecretValue = async (
    entryId: string,
    card: Extract<LogCard, { card: 'secret' }>,
    value: string,
  ): Promise<string | null> => {
    try {
      await saveSecret(projectId, card.name, {
        value,
        ...(card.group ? { group: card.group } : {}),
        description: card.description,
      });
      void queryClient.invalidateQueries({ queryKey: secretsKey(projectId) });
      await answerLogSecret(projectId, entryId, { answer: 'saved' });
      await refresh();
      return null;
    } catch (error) {
      return isApiError(error) ? error.message : "That didn't save. Please try again.";
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Everything above scrolls; who is at work (and an open question) stays at the bottom. */}
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onClickCapture={() => {
          heldAt.current = shown.current;
        }}
        onScroll={(event) => {
          const element = event.currentTarget;
          atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
      >
        {lead}
        {/* Before anything is connected or said, the lead (the connect card) says it all. */}
        {!quiet && (
          <div className="flex items-center gap-1 border-b border-separator py-1.5 pr-1.5 pl-3">
            <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
              {names.length > 0 ? (
                <>
                  {/* "MCPs" (you, 2026-12-07), with the connected apps as logos: their names are in the card above. */}
                  <span className="font-medium">MCPs</span>
                  <span className="sr-only">: {names.join(', ')}</span>
                  <span aria-hidden className="ml-1 flex items-center gap-1">
                    {names.map((name) => (
                      <span key={name} title={name}>
                        <ClientLogo name={name} className="size-3.5" />
                      </span>
                    ))}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">No AI connected yet</span>
              )}
            </p>
            {menu}
            <HeaderButton
              label="Download log"
              disabled={entries.length === 0}
              onClick={() =>
                void downloadDataFile(logDownloadPath(projectId), 'log.md').catch(
                  (error: unknown) =>
                    toast.error(
                      error instanceof Error ? error.message : "The download didn't start.",
                    ),
                )
              }
            >
              <Download aria-hidden className="size-4" />
            </HeaderButton>
            {onToggleAnother && (
              <HeaderButton
                label={anotherOpen ? 'Close' : 'Connect another AI'}
                expanded={anotherOpen}
                onClick={onToggleAnother}
              >
                {/* The same button: "+" turns a quarter of the way round into a cross. */}
                <Plus
                  aria-hidden
                  className={cn(
                    'size-4 transition-transform duration-300 ease-out motion-reduce:transition-none',
                    anotherOpen && 'rotate-45',
                  )}
                />
              </HeaderButton>
            )}
          </div>
        )}
        {another}
        {/* Room under the last message, so it never sits on the panel's edge (you, 2026-12-07). */}
        <div className="flex flex-col gap-3 px-3 pt-3 pb-8" aria-live="polite">
          {before && (
            <button
              type="button"
              className="self-center text-xs text-muted-foreground hover:text-foreground"
              onClick={() => void loadOlder()}
            >
              Show earlier entries
            </button>
          )}
          {query.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : quiet ? null : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {composer
                ? `Tell ${app ?? 'your AI'} what to build or change. It reads your messages here, and its changes show here with a picture and Undo.`
                : app
                  ? 'Your AI’s changes show here, each with a picture and Undo.'
                  : 'Connect your AI to start. Its changes show here, each with a picture and Undo.'}
            </p>
          ) : (
            groupEntries(entries).map((item, index, items) =>
              item.type === 'work' ? (
                <ChangeCard
                  key={item.id}
                  projectId={projectId}
                  entries={item.entries}
                  reply={item.reply}
                  latest={index === items.length - 1}
                  working={
                    !item.reply &&
                    latestOf(items, item) &&
                    busy.has(item.entries[0]!.clientName ?? '')
                  }
                  undone={undone}
                  onUndoCard={undoCard}
                  onRedoCard={redoCard}
                  onUndoOne={handleUndo}
                  onRedoOne={handleRedo}
                  undoing={undoing || cardUndoing}
                />
              ) : (
                <LogEntryView
                  key={item.entry.id}
                  entry={item.entry}
                  publish={publish}
                  message={messageView(item.entry)}
                />
              ),
            )
          )}
        </div>
      </div>
      <AgentsAtWork working={working} now={tick} />
      {asking?.card.card === 'details' ? (
        <DetailsDock
          key={asking.entry.id}
          details={
            {
              formId: asking.entry.id,
              title: asking.card.title,
              intro: asking.card.intro,
              fields: asking.card.fields,
              answer: null,
            } satisfies DetailsFormData
          }
          onAnswer={(_text, answers) => void answerDetails(asking.entry.id, answers)}
          onDismiss={() => void answerDetails(asking.entry.id, null)}
        />
      ) : asking?.card.card === 'secret' ? (
        <SecretAsk
          key={asking.entry.id}
          data={
            {
              formId: asking.entry.id,
              name: asking.card.name,
              group: asking.card.group,
              description: asking.card.description,
              answer: null,
            } as SecretRequestData
          }
          onSave={(value) =>
            saveSecretValue(
              asking.entry.id,
              asking.card as Extract<LogCard, { card: 'secret' }>,
              value,
            )
          }
          onSkip={() =>
            void answerLogSecret(projectId, asking.entry.id, { answer: 'skipped' }).then(refresh)
          }
        />
      ) : asking?.card.card === 'approval' ? (
        <ApprovalAsk key={asking.entry.id} projectId={projectId} title={asking.card.title} />
      ) : null}
      {composer}
    </div>
  );
}

/** Whether a work item is its app's newest. */
function latestOf(items: readonly LogItem[], item: Extract<LogItem, { type: 'work' }>): boolean {
  const app = item.entries[0]!.clientName;
  return (
    items.findLast((other) => other.type === 'work' && other.entries[0]!.clientName === app) ===
    item
  );
}

/** An icon button in the log's top bar, named by its tooltip. */
function HeaderButton({
  label,
  disabled,
  expanded,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  expanded?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          aria-expanded={expanded}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
