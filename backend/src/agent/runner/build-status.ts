import type { BuildKind, BuildPhase, BuildStatusData } from '@repo/shared/agent';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import type { AgentWriter, RunToolState } from '../tools/ai-sdk-adapter';
import { FIRST_BUILD_POLICY } from './first-build-policy';

/**
 * BUILDER-ENHANCEMENTS J9: honest progress. The run says where it is in code's own words (`data-build-status`), so the
 * chat's live line and the building canvas never guess ("Nearly done" during seven minutes of refused writes) and a
 * refused write is never shown as done. Kept apart from the runner and the adapter, which only call these one-liners.
 * The bookkeeping hangs off the run's tool state, so nothing here outlives the run.
 */
interface Tracker {
  kind: BuildKind;
  firstBuild: boolean;
  startedAt: string | undefined;
  /** The write attempt now running: 0 before the first write, 2 on the first retry. */
  attempt: number;
  maxAttempts: number | undefined;
  last: BuildPhase | null;
  /** The last status written, for J11's answer to "is it done?". */
  current: BuildStatusData | null;
  /** Code is doing a phase itself (the store's sample products): its own tool calls don't change the phase. */
  held: boolean;
}

const trackers = new WeakMap<RunToolState, Tracker>();

/** The owner's word for what's being built, from the project's kind (`projectKind`). */
export function buildKindOf(kind: string): BuildKind {
  if (kind === 'app' || kind === 'mixed') return 'app';
  return kind === 'store' ? 'store' : 'site';
}

/** Write attempts a one-reply first build has: a site's reply and its one repair; every step of an app's (J3: its last
 * step keeps its tools). Runner: keep this in step with the first build's step policy. */
export function maxWriteAttempts(kind: BuildKind): number {
  return kind === 'app' ? FIRST_BUILD_POLICY.appReplySteps : FIRST_BUILD_POLICY.replySteps;
}

/** Starts the run's status. Until it's called, the helpers below do nothing. */
export function startBuildStatus(
  state: RunToolState,
  options: { kind: BuildKind; firstBuild: boolean; startedAt?: Date | null },
): void {
  trackers.set(state, {
    kind: options.kind,
    firstBuild: options.firstBuild,
    startedAt: options.startedAt?.toISOString(),
    attempt: 0,
    maxAttempts: undefined,
    last: null,
    current: null,
    held: false,
  });
}

/** A one-reply first build is starting: its write attempts are known. */
export function setWriteAttempts(state: RunToolState, maxAttempts: number): void {
  const tracker = trackers.get(state);
  if (tracker) {
    tracker.maxAttempts = maxAttempts;
  }
}

/** K3.7: the first build tries once more by itself: `more` attempts on top of those already made. */
export function addWriteAttempts(state: RunToolState, more: number): void {
  const tracker = trackers.get(state);
  if (tracker) {
    tracker.maxAttempts = Math.max(tracker.attempt, tracker.maxAttempts ?? 0) + more;
  }
}

/** Writes the phase (transient: the chat and the canvas show it while the run streams). */
export function writeBuildStatus(
  writer: AgentWriter,
  state: RunToolState,
  phase: BuildPhase,
  extra: Pick<BuildStatusData, 'problems' | 'samples'> = {},
): void {
  const tracker = trackers.get(state);
  if (!tracker) {
    return;
  }
  tracker.last = phase;
  const data: BuildStatusData = {
    phase,
    kind: tracker.kind,
    firstBuild: tracker.firstBuild,
    ...(tracker.startedAt ? { startedAt: tracker.startedAt } : {}),
    ...(phase === 'fix' && tracker.attempt > 0 ? { attempt: tracker.attempt } : {}),
    ...(phase === 'fix' && tracker.maxAttempts ? { maxAttempts: tracker.maxAttempts } : {}),
    ...extra,
  };
  tracker.current = data;
  writer.write({ type: 'data-build-status', data, transient: true });
}

/** BUILDER-ENHANCEMENTS J11: where the run is now (null before its first phase, or when nothing tracks it). */
export function currentBuildStatus(state: RunToolState): BuildStatusData | null {
  return trackers.get(state)?.current ?? null;
}

/** Phases a write doesn't move the status out of: a retry stays "fixing", a fix after the checks stays theirs. */
const KEEPS_PHASE: ReadonlySet<BuildPhase> = new Set(['fix', 'check', 'finish']);

/** A change is about to be written. The first write of a round says so; a retry stays "fixing". */
export function statusOnWrite(writer: AgentWriter, state: RunToolState): void {
  const tracker = trackers.get(state);
  if (!tracker || tracker.held || (tracker.last && KEEPS_PHASE.has(tracker.last))) {
    return;
  }
  tracker.attempt = Math.max(tracker.attempt, 1);
  writeBuildStatus(writer, state, 'write');
}

/** How a write went: refused is "fixing, try N" (with the build check's problem count when it gave one), saved is
 * saved. "Nothing changed" and a file the owner locked aren't problems to fix. */
export function statusOnWriteResult(
  writer: AgentWriter,
  state: RunToolState,
  result: ToolResult,
): void {
  const tracker = trackers.get(state);
  if (!tracker || tracker.held) {
    return;
  }
  if (result.ok) {
    if (typeof result.changeSetId === 'string') {
      tracker.attempt = 0;
      writeBuildStatus(writer, state, 'saved');
    }
    return;
  }
  if (result.error.code === 'NO_CHANGE' || /locked by the owner/.test(result.error.message)) {
    return;
  }
  tracker.attempt = Math.max(tracker.attempt, 1) + 1;
  const problems = result.error.problems;
  writeBuildStatus(writer, state, 'fix', typeof problems === 'number' ? { problems } : {});
}

/** A phase code does by itself (adding the store's sample products): the phase holds while `work` runs. */
export async function duringBuildPhase<T>(
  writer: AgentWriter,
  state: RunToolState,
  phase: BuildPhase,
  extra: Pick<BuildStatusData, 'problems' | 'samples'>,
  work: () => Promise<T>,
): Promise<T> {
  const tracker = trackers.get(state);
  writeBuildStatus(writer, state, phase, extra);
  if (tracker) tracker.held = true;
  try {
    return await work();
  } finally {
    if (tracker) tracker.held = false;
  }
}
