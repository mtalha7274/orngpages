import type { AgentUIMessage } from '@repo/shared/agent';
import { estimateTokens } from '../../ai/estimate-tokens';

/** Always keep at least this many of the most recent runs verbatim. */
export const MIN_KEPT_RUNS = 2;
/** …and at most this share of the input budget. */
export const KEPT_BUDGET_FRACTION = 0.25;

export interface Boundary {
  /** Messages to replace with the summary, oldest first. Empty means there's nothing worth compacting. */
  compacted: AgentUIMessage[];
  kept: AgentUIMessage[];
}

function groupKey(message: AgentUIMessage, index: number): string {
  return message.metadata?.runId ?? `solo-${message.id}-${index}`;
}

export function messageTokens(message: AgentUIMessage): number {
  // What the history sends: provider metadata (old reasoning) stays out of it (`withoutProviderMetadata`).
  return estimateTokens(
    JSON.stringify(message.parts, (key, value: unknown) =>
      key === 'callProviderMetadata' || key === 'providerMetadata' ? undefined : value,
    ),
  );
}

/**
 * A6.5 / §7.3.2: where to cut a chat for compaction. Messages are grouped into runs (a user message and the
 * reply it triggered share a `runId`), and a run is never split, so a tool call is never separated from its
 * result. Keeps the newest runs worth at most `KEPT_BUDGET_FRACTION` of the budget, but always at least
 * `MIN_KEPT_RUNS` of them.
 */
/** `reserved`: tokens the summary itself may take (AGENT-CONTEXT-PLAN AC1.3), so summary and kept runs together stay
 * within the kept share. */
export function selectCompactionBoundary(
  messages: AgentUIMessage[],
  budget: number,
  reserved = 0,
): Boundary {
  const groups: AgentUIMessage[][] = [];
  const indexByKey = new Map<string, number>();
  messages.forEach((message, index) => {
    const key = groupKey(message, index);
    const existing = indexByKey.get(key);
    // A runId showing up again later (a steered message stored after its reply) still joins its run.
    if (existing !== undefined) {
      groups[existing]!.push(message);
      return;
    }
    indexByKey.set(key, groups.length);
    groups.push([message]);
  });

  const keepLimit = Math.max(0, budget * KEPT_BUDGET_FRACTION - reserved);
  let keptTokens = 0;
  let keptGroups = 0;
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const tokens = groups[index]!.reduce((sum, message) => sum + messageTokens(message), 0);
    if (keptGroups >= MIN_KEPT_RUNS && keptTokens + tokens > keepLimit) {
      break;
    }
    keptTokens += tokens;
    keptGroups += 1;
  }
  const cut = groups.length - keptGroups;
  return {
    compacted: groups.slice(0, cut).flat(),
    kept: groups.slice(cut).flat(),
  };
}
