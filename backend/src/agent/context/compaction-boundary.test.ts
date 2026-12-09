import type { AgentUIMessage } from '@repo/shared/agent';
import { describe, expect, it } from 'vitest';
import { MIN_KEPT_RUNS, selectCompactionBoundary } from './compaction-boundary';

function message(
  id: string,
  runId: string,
  role: 'user' | 'assistant',
  size = 100,
): AgentUIMessage {
  return {
    id,
    role,
    parts: [{ type: 'text', text: 'x'.repeat(size) }],
    metadata: {
      createdAt: new Date().toISOString(),
      runId,
      status: 'complete',
      sectionRefs: [],
      attachmentAssetIds: [],
      textFiles: [],
      optionId: null,
    },
  };
}

function runs(count: number, size = 100): AgentUIMessage[] {
  return Array.from({ length: count }, (_, index) => [
    message(`u${index}`, `r${index}`, 'user', size),
    message(`a${index}`, `r${index}`, 'assistant', size),
  ]).flat();
}

describe('selectCompactionBoundary (A6.7)', () => {
  it('never splits a run between the summary and what is kept', () => {
    const { compacted, kept } = selectCompactionBoundary(runs(10, 2_000), 10_000);
    const compactedRuns = new Set(compacted.map((m) => m.metadata?.runId));
    const keptRuns = new Set(kept.map((m) => m.metadata?.runId));
    expect([...compactedRuns].filter((run) => keptRuns.has(run))).toEqual([]);
    expect(compacted.length + kept.length).toBe(20);
  });

  it('always keeps the newest runs verbatim, even when they are big', () => {
    const { kept } = selectCompactionBoundary(runs(6, 50_000), 1_000);
    expect(new Set(kept.map((m) => m.metadata?.runId)).size).toBe(MIN_KEPT_RUNS);
    expect(kept.at(-1)?.id).toBe('a5');
  });

  it('has nothing to compact when the whole chat fits in the kept share', () => {
    expect(selectCompactionBoundary(runs(3, 10), 100_000).compacted).toEqual([]);
  });

  it('keeps a steered message with its run even though it was stored after the reply', () => {
    const history = [...runs(4, 2_000), message('steer', 'r3', 'user', 10)];
    const { compacted, kept } = selectCompactionBoundary(history, 6_000);
    expect(compacted.some((m) => m.id === 'steer')).toBe(false);
    expect(kept.some((m) => m.id === 'steer')).toBe(true);
  });
});
