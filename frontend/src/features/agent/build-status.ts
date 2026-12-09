import type { Project } from '@repo/shared';
import {
  type BuildKind,
  type BuildStatusData,
  buildStatusLine,
  elapsedText,
} from '@repo/shared/agent';
import { effectiveKind } from '@repo/shared/app';
import { useEffect, useState } from 'react';
import { useLiveStore } from './live-store';

const NO_LOG: readonly BuildStatusData[] = [];

/**
 * BUILDER-ENHANCEMENTS J9: a streaming chat's build phases so far (`data-build-status`). Without a chat, the phases of
 * whichever chat of the project is building (the preview's canvas and pill).
 */
export function useBuildStatusLog(
  projectId: string,
  sessionId?: string | null,
): readonly BuildStatusData[] {
  return useLiveStore((state) => {
    const byChat = state.byProject[projectId]?.buildStatus;
    if (!byChat) {
      return NO_LOG;
    }
    if (sessionId) {
      return byChat[sessionId] ?? NO_LOG;
    }
    return Object.values(byChat).find((log) => log.length > 0) ?? NO_LOG;
  });
}

/**
 * The live line's words for the latest phase, or null when the running step's own label says it better. Writing and
 * saving a change on a built project are the step rows' ("Updating your headline…"); everything else is code's phase.
 */
export function liveStatusText(status: BuildStatusData | undefined): string | null {
  if (!status || status.phase === 'saved' || (status.phase === 'write' && !status.firstBuild)) {
    return null;
  }
  return buildStatusLine(status);
}

/** The time now, ticking every `ms` (for an elapsed time that moves on its own). */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** "2 min" once a run has gone a minute, from its start (or the reply's), else null. */
export function useElapsed(startedAt: string | undefined): string | null {
  const now = useNow();
  return elapsedText(startedAt, now);
}

/** What the owner is building, in their word: an app, a store or a site (from the saved requirements). */
export function projectBuildKind(project: Pick<Project, 'intakeAnswers'>): BuildKind {
  const intent = project.intakeAnswers.intent;
  const kind = effectiveKind(intent);
  if (kind === 'app' || kind === 'mixed') {
    return 'app';
  }
  const store = intent?.requirements.some((item) => item.capabilities.includes('store')) ?? false;
  return store ? 'store' : 'site';
}
