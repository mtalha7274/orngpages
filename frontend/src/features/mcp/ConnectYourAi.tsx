import {
  isMcpHostId,
  MCP_HOSTS,
  type McpConnectionDto,
  type McpConnectionsResponse,
  type McpHost,
  type McpHostId,
  hostForClient,
  mcpHost,
  mcpReadyPrompt,
} from '@repo/shared/mcp';
import { ArrowLeft, ChevronRight, Info, Loader2, MoreHorizontal } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AutoHeight } from '@/components/common/AutoHeight';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCurrentUser } from '@/features/auth/hooks';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';
import { useMcpConnections } from './api';
import { AppLogo } from './AppLogo';
import { CopyBlock, HostSteps } from './HostSteps';
import { NEW_PROJECT_PROMPT } from './prompts';

/** The app this account picked last (MF3.2: the next project opens on the same app). Kept in this browser. */
function storageKey(userId: string): string {
  return `mcp-host:${userId}`;
}

function readChoice(userId: string | undefined): McpHostId | null {
  if (!userId) return null;
  try {
    const stored = localStorage.getItem(storageKey(userId));
    return isMcpHostId(stored) ? stored : null;
  } catch {
    return null;
  }
}

function saveChoice(userId: string | undefined, id: McpHostId | null): void {
  if (!userId) return;
  try {
    if (id) localStorage.setItem(storageKey(userId), id);
    else localStorage.removeItem(storageKey(userId));
  } catch {
    // Private mode: the choice just isn't remembered.
  }
}

/** The first connection that reaches this project, if any. */
export function connectionFor(
  connections: readonly McpConnectionDto[] | undefined,
  projectId: string,
): McpConnectionDto | null {
  return connectionsFor(connections, projectId)[0] ?? null;
}

/** Every connection that reaches this project (all of them are shown, not just the first). */
export function connectionsFor(
  connections: readonly McpConnectionDto[] | undefined,
  projectId: string,
): McpConnectionDto[] {
  return (connections ?? []).filter(
    (connection) =>
      connection.allProjects || connection.projects.some((project) => project.id === projectId),
  );
}

function connectionIds(data: McpConnectionsResponse | undefined): ReadonlySet<string> {
  return new Set(data?.connections.map((candidate) => candidate.id));
}

/** MF3.4: the consent page pre-ticks this project for the next 15 minutes. Best effort: it's only a convenience. */
function rememberConnecting(projectId: string): void {
  void apiRequest('/mcp-connections/connecting', {
    method: 'POST',
    body: { projectId },
  }).catch(() => undefined);
}

/** The apps as one quiet list (you, 2026-12-07): a slim row each, "Other apps" as its last row. */
function Picker({ onPick, hint }: { onPick: (id: McpHostId) => void; hint: boolean }) {
  const [showOther, setShowOther] = useState(false);
  // Still folding away after closing: the apps stay mounted until it's done.
  const [leaving, setLeaving] = useState(false);
  const toggleOther = () => {
    if (showOther) {
      setShowOther(false);
      setLeaving(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } else {
      setShowOther(true);
      setLeaving(false);
    }
  };
  const cards = MCP_HOSTS.filter((host) => host.group === 'card');
  const others = MCP_HOSTS.filter((host) => host.group === 'other');
  const row =
    'group flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60';
  return (
    <>
      {hint && (
        <p className="mt-1 text-sm text-muted-foreground">
          Pick the AI you use. Its changes show here live.
        </p>
      )}
      <ul className="mt-3 divide-y divide-separator overflow-hidden rounded-xl border border-separator">
        {cards.map((host) => (
          <li key={host.id}>
            <button
              type="button"
              title={host.tagline}
              onClick={() => onPick(host.id)}
              className={row}
            >
              <AppLogo host={host} className="size-5" />
              <span className="min-w-0 flex-1 font-medium">{host.name}</span>
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden
              />
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            aria-expanded={showOther}
            onClick={toggleOther}
            className={cn(row, 'text-muted-foreground hover:text-foreground')}
          >
            <MoreHorizontal className="size-5 shrink-0" aria-hidden />
            <span className="flex-1">Other apps</span>
            <ChevronRight
              className={cn(
                'size-4 shrink-0 transition-transform duration-200',
                showOther && 'rotate-90',
              )}
              aria-hidden
            />
          </button>
          {/* It grows open and folds away (the card's height follows), rather than jumping. */}
          {(showOther || leaving) && (
            <div
              inert={!showOther || undefined}
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
                'starting:grid-rows-[0fr] starting:opacity-0',
                showOther ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
              )}
              onTransitionEnd={(event) => {
                if (!showOther && event.target === event.currentTarget) setLeaving(false);
              }}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="flex flex-wrap gap-1.5 px-3 pt-2.5 pb-3">
                  {others.map((host) => (
                    <Button
                      key={host.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onPick(host.id)}
                    >
                      <AppLogo host={host} className="size-4 text-[10px]" />
                      {host.name}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </li>
      </ul>
    </>
  );
}

function HostFlow({ host, onPick }: { host: McpHost; onPick: (id: McpHostId) => void }) {
  return (
    <>
      {host.limits && (
        <div
          role="note"
          className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"
        >
          <Info className="mt-px size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {host.limits}{' '}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-4 hover:text-foreground/80"
              onClick={() => onPick('claude')}
            >
              Use Claude instead
            </button>
          </span>
        </div>
      )}
      <div className="mt-4">
        <HostSteps host={host} />
      </div>
      <div className="mt-4 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <output className="flex items-center gap-1.5">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Waiting for {host.name} to connect…
        </output>
        <Link to="/help/connect-ai-tools" className="hover:text-foreground">
          Help
        </Link>
      </div>
    </>
  );
}

/** "Codex", "Codex and Claude Code", "Codex, Cursor and Claude Code". */
function all(names: readonly string[]): string {
  return names.length <= 1
    ? (names[0] ?? 'Your AI')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * MF3.5: the apps connected to this project, and the words that start the build. Kept to one line and the message
 * (you, 2026-12-07): connecting another app and managing them sit in a small menu.
 */
function Connected({
  connections,
  projectName,
  prompt,
  onAnother,
}: {
  connections: readonly McpConnectionDto[];
  /** Absent on the account's setup page: the words then ask the AI to make the first project. */
  projectName?: string;
  /** The words to paste instead (the setup page with a request waiting). */
  prompt?: string;
  onAnother: () => void;
}) {
  const names = [...new Set(connections.map((connection) => connection.appName))];
  return (
    <>
      <div className="flex items-center gap-2.5">
        <ul aria-label="Connected apps" className="flex shrink-0 items-center gap-1.5">
          {names.map((name) => (
            <li key={name} title={name} className="flex">
              <AppLogo host={hostForClient(name) ?? { id: 'generic', name }} className="size-5" />
              <span className="sr-only">{name}</span>
            </li>
          ))}
        </ul>
        <h2 className="min-w-0 flex-1 text-sm font-medium">
          {all(names)} connected
          <span
            aria-hidden
            className="ml-2 inline-block size-1.5 -translate-y-px rounded-full bg-success align-middle"
          />
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Connected app options"
              className="-mr-1.5 text-muted-foreground"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onSelect={onAnother}>Connect another app</DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/account#connected-apps">Manage apps</Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">Paste this into your AI to start:</p>
      <CopyBlock
        text={prompt ?? (projectName ? mcpReadyPrompt(projectName) : NEW_PROJECT_PROMPT)}
        label="Copy the message"
        mono={false}
      />
      {!projectName && (
        <p className="mt-2.5 text-xs text-muted-foreground">
          It makes your project, and the project opens here by itself.
        </p>
      )}
    </>
  );
}

/**
 * MCP-FIRST-PLAN MF3.2 to MF3.5: where the AI chat was, the owner connects their own AI. Three cards (Claude, ChatGPT,
 * Gemini) and "Other apps"; only the picked app's steps show, the choice is remembered. It waits live: the consent
 * page's approval sends `mcp.connection.updated`, which refreshes the connections, and the card moves on to the ready
 * prompt by itself.
 */
export function ConnectYourAi({
  projectId,
  projectName,
  prompt,
  another = false,
}: {
  /** Absent on the account's setup page (`/onboarding/connect`): any connected app counts. */
  projectId?: string;
  projectName?: string;
  /** The words to paste once connected, instead of the usual ones. */
  prompt?: string;
  /** MF3.9: opened to connect one more app: the apps connected now don't count, the card waits for a new one. */
  another?: boolean;
}) {
  const userId = useCurrentUser()?.id;
  const [chosen, setChosen] = useState<McpHostId | null>(() =>
    another ? null : readChoice(userId),
  );
  // "Connect another app": the connections there were then don't count, so the card waits for a new one.
  const [earlier, setEarlier] = useState<ReadonlySet<string> | null>(null);
  // Opened for another app: until the first answer is kept (just below), the apps in any answer are the earlier ones.
  const ignored = (data: McpConnectionsResponse | undefined) =>
    earlier ?? (another ? connectionIds(data) : null);
  const reaching = (data: McpConnectionsResponse | undefined) => {
    const fresh = (data?.connections ?? []).filter(
      (candidate) => !ignored(data)?.has(candidate.id),
    );
    return projectId ? connectionsFor(fresh, projectId) : fresh;
  };
  const connections = useMcpConnections(true, (data) => reaching(data).length === 0);
  const connected = reaching(connections.data);
  const connection = connected[0] ?? null;
  // Kept from the first answer on (set while rendering: React's way to adjust state to new data).
  if (another && !earlier && connections.data) setEarlier(connectionIds(connections.data));
  // The log below learns of the connection from the same event; if that was missed, tell it now (its field unlocks).
  const queryClient = useQueryClient();
  const connectedId = connection?.id;
  useEffect(() => {
    if (connectedId && projectId) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
    }
  }, [connectedId, projectId, queryClient]);

  useEffect(() => {
    if (projectId) rememberConnecting(projectId);
  }, [projectId]);

  // Picking an app slides its steps in from the right; going back slides the list in from the left. Nothing moves on
  // first show.
  const [slide, setSlide] = useState<'forward' | 'back' | null>(null);
  const pick = (id: McpHostId | null) => {
    setSlide(id ? 'forward' : 'back');
    setChosen(id);
    saveChoice(userId, id);
  };

  let body;
  const host = !connection && chosen ? mcpHost(chosen) : null;
  if (connection) {
    body = (
      <Connected
        connections={connected}
        projectName={projectName}
        prompt={prompt}
        onAnother={() => {
          setEarlier(connectionIds(connections.data));
          setSlide('back');
          setChosen(null);
        }}
      />
    );
  } else if (host) {
    body = <HostFlow host={host} onPick={pick} />;
  } else {
    body = <Picker onPick={pick} hint={!another} />;
  }
  return (
    <section className={cn('overflow-hidden px-4 pb-4', another ? 'pt-4' : 'pt-5')}>
      {/* The card grows or shrinks to the new content (an app's steps, the connected view) instead of jumping. */}
      <AutoHeight>
        <div
          key={connection ? 'connected' : (host?.id ?? 'picker')}
          className={cn(
            slide &&
              'motion-safe:animate-in motion-safe:duration-300 motion-safe:ease-out motion-safe:fade-in-0',
            slide === 'forward' && 'motion-safe:slide-in-from-right-8',
            slide === 'back' && 'motion-safe:slide-in-from-left-8',
          )}
        >
          {connection ? null : host ? (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Use a different app"
                className="-ml-1.5"
                onClick={() => pick(null)}
              >
                <ArrowLeft className="size-4" aria-hidden />
              </Button>
              <AppLogo host={host} className="mr-1" />
              <h2 className="font-heading text-base font-semibold">Connect {host.name}</h2>
            </div>
          ) : (
            <h2 className={cn('font-heading font-semibold', another ? 'text-sm' : 'text-base')}>
              {another ? 'Connect another AI' : 'Connect your AI'}
            </h2>
          )}
          {body}
        </div>
      </AutoHeight>
    </section>
  );
}
