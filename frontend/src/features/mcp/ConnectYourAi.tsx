import { hostForClient, type McpConnectionDto, mcpHost, mcpReadyPrompt } from '@repo/shared/mcp';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, MoreHorizontal } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { AutoHeight } from '@/components/common/AutoHeight';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { connectAiPath } from '@/features/onboarding/setup-paths';
import { queryKeys } from '@/lib/api/query-keys';
import { useMcpConnections } from './api';
import { AppLogo } from './AppLogo';
import { afterConnectingText } from './HostGuide';
import { CopyBlock } from './HostSteps';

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
  projectId,
  projectName,
}: {
  connections: readonly McpConnectionDto[];
  projectId: string;
  projectName: string;
}) {
  const names = [...new Set(connections.map((connection) => connection.appName))];
  const first = names.length === 1 ? afterConnectingText(hostForClient(names[0]!)) : null;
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
            <DropdownMenuItem asChild>
              <Link to={connectAiPath(projectId)}>Connect another app</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/account#connected-apps">Manage apps</Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {first && <p className="mt-3 text-sm text-pretty text-muted-foreground">{first}</p>}
      <p className="mt-3 text-sm text-muted-foreground">Paste this into your AI to start:</p>
      <CopyBlock text={mcpReadyPrompt(projectName)} label="Copy the message" mono={false} />
    </>
  );
}

/** Before one is connected: the way to the steps. */
function Invite({ projectId }: { projectId: string }) {
  return (
    <>
      <div aria-hidden className="flex -space-x-1.5">
        {(['claude', 'chatgpt', 'gemini'] as const).map((id) => (
          <span
            key={id}
            className="grid size-8 place-items-center rounded-full bg-card ring-1 ring-border"
          >
            <AppLogo host={mcpHost(id)} className="size-4.5" />
          </span>
        ))}
      </div>
      <h2 className="mt-3 font-heading text-base font-semibold">Connect your AI</h2>
      <p className="mt-1 text-sm text-pretty text-muted-foreground">
        The AI you already use builds this site. Its changes show here live.
      </p>
      <Button asChild className="mt-4 w-full">
        <Link to={connectAiPath(projectId)}>
          Connect <ArrowRight aria-hidden />
        </Link>
      </Button>
    </>
  );
}

/**
 * MCP-FIRST-PLAN MF3.2 to MF3.5: where the AI chat was. Once an app reaches the project, the words that start the
 * build; before that, the way to connecting one. Connecting itself is never here (you, 2026-12-23): it's the same full
 * steps as after sign-up (`/onboarding/connect`), which come back to this project.
 */
export function ConnectYourAi({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  // It can also be approved from another tab, or from the app itself: it still shows here by itself.
  const connections = useMcpConnections(
    true,
    (data) => connectionsFor(data?.connections, projectId).length === 0,
  );
  const connected = connectionsFor(connections.data?.connections, projectId);
  // The log below learns of the connection from the same event; if that was missed, tell it now (its field unlocks).
  const queryClient = useQueryClient();
  const connectedId = connected[0]?.id;
  useEffect(() => {
    if (connectedId) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectLog(projectId) });
    }
  }, [connectedId, projectId, queryClient]);

  // Nothing until it's known, so "Connect your AI" never flashes at an owner whose AI is connected.
  const view = connections.isPending ? 'loading' : connectedId ? 'connected' : 'invite';
  return (
    <section className="px-4 pt-5 pb-4">
      {/* It eases to its new height. The room at the sides is for the focus rings that would be cut off. */}
      <AutoHeight className="-mx-1">
        <div
          key={view}
          className="px-1 pb-1 motion-safe:animate-in motion-safe:duration-300 motion-safe:ease-out motion-safe:fade-in-0"
        >
          {view === 'connected' && (
            <Connected connections={connected} projectId={projectId} projectName={projectName} />
          )}
          {view === 'invite' && <Invite projectId={projectId} />}
        </div>
      </AutoHeight>
    </section>
  );
}
