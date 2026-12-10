import type { Project, TerminalSyncStatus } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  Clock,
  GitMerge,
  Loader2,
  Power,
  RotateCw,
  SquareTerminal,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';
import { openTerminal, stopTerminal, terminalStatusQuery } from './api';

type Phase =
  | { kind: 'starting' }
  | { kind: 'running'; url: string; folder: string }
  | { kind: 'stopped' }
  | { kind: 'failed'; message: string };

/** The folder's last save, in a word or two, with its icon. */
function statusLabel(status: TerminalSyncStatus | null | undefined) {
  switch (status?.state) {
    case 'saved':
      return { Icon: Check, text: 'Saved', tone: 'text-emerald-600 dark:text-emerald-400' };
    case 'refused':
      return { Icon: AlertTriangle, text: 'Not saved', tone: 'text-amber-600 dark:text-amber-400' };
    case 'conflict':
      return {
        Icon: GitMerge,
        text: 'Changed in both',
        tone: 'text-amber-600 dark:text-amber-400',
      };
    case 'busy':
      return { Icon: Clock, text: 'Waiting for the builder', tone: 'text-muted-foreground' };
    case 'error':
      return { Icon: AlertTriangle, text: 'Sync failed', tone: 'text-destructive' };
    default:
      return { Icon: Check, text: 'Watching for changes', tone: 'text-muted-foreground' };
  }
}

/**
 * OPEN-SOURCE-PLAN OS5: the builder's Terminal (self-hosted). A shell in the project's folder, for the owner's own
 * Claude Code or Codex; what they change there is saved through the same build check as the builder's AI. The
 * terminal itself is ttyd, framed through our proxy after a one-time link (`POST …/terminal`).
 */
export function TerminalPanel({ project }: { project: Project }) {
  const projectId = project.id;
  const queryClient = useQueryClient();
  const [opened, setPhase] = useState<Phase>({ kind: 'starting' });
  const [loaded, setLoaded] = useState(false);
  const status = useQuery({
    ...terminalStatusQuery(projectId),
    enabled: opened.kind === 'running',
  });
  // Stopped by itself (idle, or its shell exited): say so instead of a dead frame.
  const phase: Phase =
    opened.kind === 'running' && status.data?.running === false ? { kind: 'stopped' } : opened;
  const live = phase.kind === 'running';

  const start = useCallback(async () => {
    setPhase({ kind: 'starting' });
    setLoaded(false);
    try {
      const terminal = await openTerminal(projectId);
      queryClient.setQueryData(queryKeys.terminal(projectId), {
        running: true,
        folder: terminal.folder,
        status: terminal.status,
      });
      setPhase({ kind: 'running', url: terminal.url, folder: terminal.folder });
    } catch (error) {
      setPhase({
        kind: 'failed',
        message: isApiError(error) ? error.message : "The terminal didn't start. Try again.",
      });
    }
  }, [projectId, queryClient]);

  // Opening the tab opens the terminal (once per visit; the folder and its shell are reused while they run).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  const stop = useMutation({
    mutationFn: () => stopTerminal(projectId),
    onSettled: () => setPhase({ kind: 'stopped' }),
  });

  const sync = status.data?.status;
  const label = statusLabel(sync);
  const problem = sync && ['refused', 'conflict', 'error'].includes(sync.state) ? sync : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-separator px-3 text-[13px]">
        <SquareTerminal className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="font-medium">Terminal</span>
        {phase.kind === 'running' && (
          <span className="flex min-w-0 animate-rise items-center gap-1 text-muted-foreground">
            <span className="truncate font-mono text-xs" title={phase.folder}>
              {phase.folder}
            </span>
            <CopyButton
              value={phase.folder}
              label="Copy the folder's path"
              iconOnly
              variant="ghost"
              size="icon-xs"
            />
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {live && (
            <span
              className={cn(
                'mr-1 flex items-center gap-1 text-xs transition-colors duration-300 motion-reduce:transition-none',
                label.tone,
              )}
              aria-live="polite"
            >
              <label.Icon className="size-3.5" aria-hidden />
              {label.text}
            </span>
          )}
          {live && (
            <Button variant="ghost" size="xs" onClick={() => void start()} title="Reconnect">
              <RotateCw aria-hidden />
              <span className="sr-only sm:not-sr-only">Reconnect</span>
            </Button>
          )}
          {live && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => stop.mutate()}
              disabled={stop.isPending}
              title="Stop the shell and what runs in it"
            >
              <Power aria-hidden />
              <span className="sr-only sm:not-sr-only">Stop</span>
            </Button>
          )}
        </span>
      </div>

      {/* The last save's problems fold open under the bar, and away once a save goes through. */}
      <div
        className={cn(
          'grid shrink-0 transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none',
          live && problem ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          {problem && (
            <div className="border-b border-separator bg-amber-500/[0.06] px-3 py-2 text-xs">
              <p>{problem.message}</p>
              {problem.diagnostics.length > 0 && (
                <ul className="mt-1 max-h-24 space-y-0.5 overflow-auto font-mono text-[11px] text-muted-foreground">
                  {problem.diagnostics.slice(0, 8).map((d) => (
                    <li key={`${d.file}:${d.line}:${d.column}:${d.message}`}>
                      {d.file ?? '-'}
                      {d.line ? `:${d.line}` : ''}: {d.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {phase.kind === 'running' ? (
        <div className="relative min-h-0 flex-1 bg-[#0a0a0a]">
          {!loaded && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-white/60">
              <Loader2
                className="mr-2 size-4 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
              Connecting…
            </div>
          )}
          {/* oxlint-disable-next-line react/iframe-missing-sandbox */}
          <iframe
            key={phase.url}
            src={phase.url}
            title={`Terminal for ${project.name}`}
            // xterm.js copies and pastes through the clipboard.
            allow="clipboard-read; clipboard-write"
            // Our own origin on purpose: its cookie (SameSite=Strict) and socket (Origin checked) need it, so a sandbox
            // couldn't isolate it anyway. The page is ttyd's, served by our proxy under its own CSP.
            onLoad={() => setLoaded(true)}
            className={cn(
              'absolute inset-0 size-full border-0 transition-opacity duration-300 motion-reduce:transition-none',
              loaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        </div>
      ) : phase.kind === 'starting' ? (
        <div className="flex flex-1 animate-rise items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          Writing the project to its folder and opening the terminal…
        </div>
      ) : phase.kind === 'failed' ? (
        <PanelEmpty
          icon={SquareTerminal}
          title="The terminal didn't open"
          description={phase.message}
          action={<Button onClick={() => void start()}>Try again</Button>}
        />
      ) : (
        <PanelEmpty
          icon={SquareTerminal}
          title="The terminal is stopped"
          description="Its folder is kept. Open it again to carry on: run claude or codex there, and what they change is saved to your site."
          action={<Button onClick={() => void start()}>Open the terminal</Button>}
        />
      )}
    </div>
  );
}
