import { lazy, Suspense, useState } from 'react';
import type { Project } from '@repo/shared';
import { cn } from '@/lib/utils';

const TerminalPanel = lazy(() =>
  import('./TerminalPanel').then((module) => ({ default: module.TerminalPanel })),
);

/**
 * OPEN-SOURCE-PLAN OS5 (2026-12-10): the Terminal stays mounted once opened, only hidden while another view shows, so
 * switching to the preview and back keeps its connection and its screen. What runs in it carries on regardless: the
 * server keeps the shell in tmux, so a closed tab or a reload reattaches to the same session.
 */
export function KeptTerminal({ project, visible }: { project: Project; visible: boolean }) {
  // Opened the first time it shows, then never closed (state set while rendering: React's derived-state pattern).
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', !visible && 'hidden')}>
      <Suspense fallback={null}>
        <TerminalPanel project={project} />
      </Suspense>
    </div>
  );
}
