import type { DetailsFormData } from '@repo/shared/agent';
import type { SecretRequestData } from '@repo/shared/app';
import { PRODUCT_NAME } from '@repo/shared';
import {
  groupEntries,
  hostForClient,
  type LogItem,
  spanText,
  type LogCard,
  type LogEntryDto,
  type LogPageDto,
  type LogWorking,
  workingState,
} from '@repo/shared/mcp';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, FileText, Globe, Info, Plus, Undo2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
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
} from './api';
import { ChangeCard } from './ChangeCard';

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

/** MF4 5.4: what to tell their AI to read the log now (no app lets us wake it). */
export function nudgeText(): string {
  return `check my ${PRODUCT_NAME} messages`;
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

function Waiting({ entry, app }: { entry: LogEntryDto; app: string | null }) {
  if (entry.readAt) {
    return (
      <p className="mt-1 flex items-center justify-end gap-1 text-xs text-muted-foreground">
        <Check aria-hidden className="size-3" /> Read by {entry.readBy ?? 'your AI'}
      </p>
    );
  }
  return (
    <p className="mt-0.5 flex items-center justify-end gap-0.5 text-xs text-muted-foreground">
      <span className="mr-0.5">Waiting for {app ?? 'your AI'}</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="About waiting"
            className="inline-flex size-6 items-center justify-center rounded-full hover:text-foreground"
          >
            <Info aria-hidden className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">
          Your AI reads this the next time it works on your site.
        </TooltipContent>
      </Tooltip>
      {/* What to tell the app to read it now. */}
      <CopyButton
        value={nudgeText()}
        label={`Copy "${nudgeText()}" to start it now`}
        iconOnly
        variant="ghost"
      />
    </p>
  );
}

/** The owner's words: written here, or asked in the app's own chat and posted by it (a request). */
function OwnerBubble({ entry, app }: { entry: LogEntryDto; app: string | null }) {
  return (
    <div className="flex flex-col items-end">
      <div className="max-w-[85%] rounded-2xl bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
        {entry.text}
      </div>
      {entry.actorName && (
        // TEAMS-PLAN TM3: written by someone the project is shared with.
        <p className="mt-1 text-xs text-muted-foreground">{entry.actorName}</p>
      )}
      {entry.kind === 'REQUEST' ? (
        <p className="mt-1 text-xs text-muted-foreground">In {entry.clientName ?? 'your AI'}</p>
      ) : (
        <Waiting entry={entry} app={app} />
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
  app,
  publish,
}: {
  entry: LogEntryDto;
  app: string | null;
  publish?: PublishUndo;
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
    return <OwnerBubble entry={entry} app={app} />;
  }
  if (entry.kind === 'CARD') {
    const card = entry.data as unknown as LogCard;
    return (
      <p className="px-1 text-sm text-muted-foreground">
        {entry.clientName ?? 'Your AI'}
        {entry.actorName && ` (${entry.actorName})`} asked:{' '}
        <span className="font-medium text-foreground">
          {card.card === 'details' ? card.title : card.name}
        </span>
        {card.answer === 'saved' && ' · Answered'}
        {card.answer === 'skipped' && ' · Skipped'}
      </p>
    );
  }
  return (
    <div className="text-sm">
      <p className="mb-1 text-xs text-muted-foreground">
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
}) {
  const queryClient = useQueryClient();
  const query = useQuery(projectLogQuery(projectId));
  const [older, setOlder] = useState<LogEntryDto[]>([]);
  const [olderBefore, setOlderBefore] = useState<string | null | undefined>(undefined);
  // MF4.9: each app's newest work line shimmers while it's at work on it.
  const working = query.data?.working ?? [];
  const tick = useTick(15_000, working.length > 0);
  const busy = new Set(
    working
      .filter((entry) => workingState(entry, tick) === 'working')
      .map((entry) => entry.clientName),
  );
  // Like a chat: opens at the newest entry, and follows new ones while the owner is at the bottom.
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return undefined;
    const follow = () => {
      if (atBottom.current) element.scrollTop = element.scrollHeight;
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

  if (query.isError) {
    return (
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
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
              {app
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
                <LogEntryView key={item.entry.id} entry={item.entry} app={app} publish={publish} />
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
      ) : null}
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
