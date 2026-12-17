import { workingState } from '@repo/shared/mcp';
import { useQuery } from '@tanstack/react-query';
import { Bot, Ellipsis } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AgentChatPanel } from '@/features/agent/components/AgentChatPanel';
import { ChatTools } from '@/features/agent/components/ChatTools';
import { DropOverlay, useFileDrop } from '@/features/agent/components/FileDrop';
import type { useCurrentSession } from '@/features/agent/use-sessions';
import { useNow } from '@/features/agent/build-status';
import { useAuthStore } from '@/features/auth/auth-store';
import { useBuilderChat, useHasFeature } from '@/features/auth/hooks';
import { ConnectYourAi } from '@/features/mcp/ConnectYourAi';
import { projectLogQuery } from '@/features/project-log/api';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LogComposer, type LogComposerHandle } from '@/features/project-log/LogComposer';
import { currentApp, ProjectLogPanel } from '@/features/project-log/ProjectLogPanel';
import {
  SentPopup,
  setSentPopupOff,
  skipSentPopup,
  useSentPopupOff,
} from '@/features/project-log/SentPopup';
import { can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';
import { cn } from '@/lib/utils';
import type { useSectionSelect } from './use-section-select';

interface ChatSlotProps {
  projectId: string;
  sessions: ReturnType<typeof useCurrentSession>;
  select: ReturnType<typeof useSectionSelect>;
}

/** MCP-FIRST-PLAN MF1.5: the builder's chat side: the AI chat, or, while it's off for this account, building with the
 * owner's own AI. */
export function ChatSlot(props: ChatSlotProps) {
  return useBuilderChat() ? <ChatWithLog {...props} /> : <ChatOffPanel {...props} />;
}

/** With the AI chat on and connecting an AI allowed, the chat side has two tabs, and the chat's own tools (New chat,
 * Copy) sit under them in the AI chat tab rather than in the top bar. */
export function useChatTabs(): boolean {
  const builderChat = useBuilderChat();
  const canConnect = useHasFeature('mcp');
  return builderChat && canConnect;
}

/** TEAMS-PLAN TM7.3: the project is shared with someone, so its timeline (member changes, publishes with Undo) shows
 * even for an account that can't connect an AI. */
function useHasTeam(projectId: string): boolean {
  return useQuery(projectLogQuery(projectId)).data?.team === true;
}

/** Whether this project has a connected AI or anything in its log; null while the log loads. */
function useHasLog(projectId: string): boolean | null {
  const log = useQuery(projectLogQuery(projectId));
  if (!log.data) return log.isError ? false : null;
  return log.data.connections.length > 0 || log.data.entries.length > 0;
}

/**
 * MF4 (section 1): with the chat on, the chat side has a "Your AI" tab first (MF11.9) next to the chat, always (you,
 * 2026-12-10: an owner who skipped connecting at sign-up must still find it, on a phone too). It opens first once the
 * project has a connected AI or a log (you, 2026-12-07); before that the chat opens first, with "Your AI" holding the
 * connect card one tap away.
 */
function ChatWithLog(props: ChatSlotProps) {
  const tabs = useChatTabs();
  const team = useHasTeam(props.projectId);
  if (!tabs && !team) return <AgentChatPanel {...props} />;
  return <ChatTabs {...props} canConnect={tabs} />;
}

function ChatTabs({ canConnect, ...props }: ChatSlotProps & { canConnect: boolean }) {
  const hasLog = useHasLog(props.projectId);
  // TM7.3: the owner's email about a member's publish opens the timeline (`?timeline=1`).
  const [params] = useSearchParams();
  const asked = params.get('timeline') === '1';
  // Until the owner picks a tab, the default follows the log; nothing opens while it loads, so neither tab flickers.
  const [picked, setPicked] = useState<'chat' | 'log' | null>(null);
  const tab = picked ?? (asked ? 'log' : hasLog === null ? null : hasLog ? 'log' : 'chat');
  const setTab = setPicked;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" className="flex gap-1 border-b border-separator px-3 pt-2">
        {(
          [
            // Without connecting an AI, the tab is the team's timeline only.
            ['log', canConnect ? 'Your AI' : 'Timeline'],
            ['chat', 'AI chat'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={cn(
              '-mb-px border-b-2 px-2 pb-1.5 text-sm',
              tab === id
                ? 'border-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'chat' ? (
        <>
          {/* Like the log's "Changes" row: the chat's tools under the tabs. */}
          <div className="flex items-center gap-1 border-b border-separator py-1.5 pr-1.5 pl-3">
            <p className="flex-1 text-sm font-medium">Chat</p>
            <ChatTools sessions={props.sessions} />
          </div>
          <AgentChatPanel {...props} />
        </>
      ) : tab === 'log' ? (
        <YourAiLog
          key={props.projectId}
          projectId={props.projectId}
          select={props.select}
          canConnect={canConnect}
        />
      ) : null}
    </div>
  );
}

/**
 * The "Your AI" log, with the chat off or as the chat's first tab: the connect card until the connected AI has written,
 * then the log's "+" for one more app (MF3.9).
 */
function YourAiLog({
  projectId,
  select,
  lead,
  canConnect = true,
}: {
  projectId: string;
  select: ReturnType<typeof useSectionSelect>;
  lead?: ReactNode;
  /** TM7.3: false shows the timeline alone, with no connect card and no "+" (the account can't connect an AI). */
  canConnect?: boolean;
}) {
  const project = useProject();
  const log = useQuery(projectLogQuery(projectId));
  // MF3 + MF4: the connect card (then its ready prompt) stays on top until the connected AI has written in the log.
  const appStarted = (log.data?.entries ?? []).some((entry) => entry.author === 'APP');
  // MF3.9: "Connect another AI" from the log's top bar brings the card back for one more app.
  const [adding, setAdding] = useState(false);
  // It unfolds when opened, and folds away before it goes (the AnimatedRow pattern).
  const [closing, setClosing] = useState(false);
  // Opening, closing, or opening again while it folds away.
  const toggleAnother = () => {
    if (!adding) setAdding(true);
    else if (closing) setClosing(false);
    // No transition to wait for when motion is reduced.
    else if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setAdding(false);
    else setClosing(true);
  };
  // YOUR-AI-PLAN YA3.3: the field to the owner's own AI, and files dropped anywhere on the panel.
  const composer = useRef<LogComposerHandle>(null);
  const drop = useFileDrop((files) => composer.current?.addFiles(files));
  const impersonating = useAuthStore((state) => state.impersonation !== null);
  const names = [...new Set(log.data?.connections.map((connection) => connection.clientName))];
  const now = useNow();
  const working = (log.data?.working ?? []).find((entry) => workingState(entry, now) === 'working');
  // YOUR-AI-PLAN YA4: after a send, "sent", and the two ways on: wait for the AI, or paste the line into it now.
  // As things stood at the send, so the popup doesn't change under the owner while it's open.
  const userId = useAuthStore((state) => state.user?.id);
  const popupOff = useSentPopupOff(userId);
  const [popup, setPopup] = useState<{ app: string | null; working: boolean } | null>(null);
  const [popupOpen, setPopupOpen] = useState(false);
  const onSent = () => {
    if (userId && !skipSentPopup({ connected: names.length > 0, off: popupOff })) {
      setPopup({
        app: working?.clientName ?? currentApp(log.data),
        working: Boolean(working),
      });
      setPopupOpen(true);
    }
  };
  const locked = impersonating
    ? 'Signed in as the owner: you can read their messages, not send one'
    : !can(project, 'chat')
      ? 'Your role on this project can’t message its AI'
      : undefined;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...(canConnect ? drop.handlers : {})}>
      {canConnect && drop.dragging && <DropOverlay />}
      <ProjectLogPanel
        // Another project (the AI made one, MF3.8) starts its own log: no earlier entries carried over.
        key={projectId}
        projectId={projectId}
        // MF3.9: the log's "+" turns into a cross while the card for one more app is open below its top bar.
        onToggleAnother={canConnect && appStarted ? toggleAnother : undefined}
        anotherOpen={adding && !closing}
        another={
          appStarted &&
          adding && (
            <div
              inert={closing || undefined}
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
                'starting:grid-rows-[0fr] starting:opacity-0',
                closing ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
              )}
              onTransitionEnd={(event) => {
                if (closing && event.target === event.currentTarget) {
                  setAdding(false);
                  setClosing(false);
                }
              }}
            >
              <div className="min-h-0 overflow-hidden border-b border-separator">
                <ConnectYourAi projectId={projectId} projectName={project.name} another />
              </div>
            </div>
          )
        }
        lead={
          <>
            {canConnect && !appStarted && (
              <ConnectYourAi projectId={projectId} projectName={project.name} />
            )}
            {lead}
          </>
        }
        composer={
          canConnect && (
            <LogComposer
              ref={composer}
              projectId={projectId}
              app={names.length === 1 ? names[0]! : null}
              workingApp={working?.clientName ?? null}
              refs={select.logRefs}
              onAddRefs={select.addLogRefs}
              onRemoveRef={select.removeLogRef}
              onClearRefs={select.clearLogRefs}
              focusNonce={select.focusNonce}
              locked={locked}
              onSent={onSent}
            />
          )
        }
        menu={
          canConnect &&
          userId && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label="More">
                  <Ellipsis aria-hidden className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuCheckboxItem
                  checked={!popupOff}
                  onCheckedChange={(checked) => setSentPopupOff(userId, !checked)}
                >
                  Show the instruction after sending
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      />
      {userId && popup && (
        <SentPopup
          open={popupOpen}
          onOpenChange={setPopupOpen}
          userId={userId}
          projectName={project.name}
          app={popup.app}
          working={popup.working}
        />
      )}
    </div>
  );
}

/**
 * MF1.5 and MF1.7: where the chat was. Connecting their own AI (MF3's cards; MF4 adds the shared log), and the
 * earlier AI chats to read.
 */
export function ChatOffPanel({ projectId, sessions, select }: ChatSlotProps) {
  const canConnect = useHasFeature('mcp');
  const team = useHasTeam(projectId);
  const [showEarlier, setShowEarlier] = useState(false);
  // A chat that ever had a message was active after it was made (a fresh, empty one wasn't).
  const hasEarlier = sessions.sessions.some(
    (session) => Date.parse(session.lastActivityAt) - Date.parse(session.createdAt) > 1000,
  );
  const showEarlierButton = hasEarlier && !showEarlier && (
    <button
      type="button"
      className="mx-4 mb-3 block text-left text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      onClick={() => setShowEarlier(true)}
    >
      Show earlier AI chats
    </button>
  );
  // The message field stays at the bottom: earlier chats open above the log, and the rest scrolls above the field.
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {hasEarlier && showEarlier && (
        <div className="flex min-h-0 flex-1 flex-col border-b border-separator">
          <div className="flex items-center justify-between px-3 py-2">
            <h2 className="text-sm font-semibold">Earlier AI chats</h2>
            <button
              type="button"
              className="text-sm text-muted-foreground hover:text-foreground"
              onClick={() => setShowEarlier(false)}
            >
              Hide
            </button>
          </div>
          <AgentChatPanel projectId={projectId} sessions={sessions} select={select} readOnly />
        </div>
      )}
      {canConnect ? (
        <YourAiLog projectId={projectId} select={select} lead={showEarlierButton} />
      ) : (
        <>
          <section className="m-3 rounded-xl border border-separator bg-card p-4">
            <div className="flex items-center gap-2">
              <Bot className="size-5 text-muted-foreground" aria-hidden />
              <h2 className="font-heading text-base font-semibold">Build with your own AI</h2>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Connecting your own AI is coming to your account soon. Until then you can edit text on
              the page and change your settings.
            </p>
          </section>
          {showEarlierButton}
          {/* TM7.3: a shared project's timeline, with no connect card. */}
          {team && <YourAiLog projectId={projectId} select={select} canConnect={false} />}
        </>
      )}
    </div>
  );
}
