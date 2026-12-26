import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AgentTool } from '../../chat/tools/agent-tool.interface';
import { emptyRunToolState, executeAgentTool, type ToolRunEnv } from './ai-sdk-adapter';

function envWith(): ToolRunEnv {
  return {
    context: {
      user: { id: 'u', email: '' },
      actorUserId: 'u',
      impersonated: false,
      signal: new AbortController().signal,
      project: { id: 'p', contentVersion: 1 } as never,
      runId: 'r',
      clientTimezone: 'UTC',
      sectionRefs: [],
      explicitPublishIntent: false,
    },
    writer: { write: vi.fn<() => void>(), merge: vi.fn<() => void>(), onError: undefined },
    state: emptyRunToolState(),
    assistantMessageId: 'r',
    explicitPublishIntent: false,
    liveUrl: null,
    preApproved: new Set(),
    onMutation: vi.fn<ToolRunEnv['onMutation']>(),
  };
}

const tool = (execute: AgentTool['execute'], more: Partial<AgentTool> = {}): AgentTool => ({
  name: 'create_backend',
  description: '',
  input: z.object({}),
  kind: 'mutate',
  label: () => 'Setting up',
  execute,
  ...more,
});

describe('tools that wait for the owner’s Supabase (EB9.1)', () => {
  it('gives the turn back the time they waited, once for calls side by side', async () => {
    vi.useFakeTimers();
    const env = envWith();
    env.state.deadline = Date.now() + 60_000;
    const before = env.state.deadline;
    const slow = tool(
      () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 90_000)),
      { waitsOutside: true, maxCalls: 2 },
    );
    const both = Promise.all([
      executeAgentTool(slow, {}, 'a', env),
      executeAgentTool(slow, {}, 'b', env),
    ]);
    expect(env.state.outsideCalls).toBe(2);
    await vi.advanceTimersByTimeAsync(90_000);
    await both;
    expect(env.state.outsideCalls).toBe(0);
    expect(env.state.deadline).toBe(before + 90_000);
    vi.useRealTimers();
  });

  it('may be called again as often as they say, then no more', async () => {
    const env = envWith();
    const execute = vi.fn<AgentTool['execute']>(() => Promise.resolve({ ok: true }));
    const asked = tool(execute, { kind: 'read', maxCalls: 3 });
    for (const id of ['a', 'b', 'c', 'd']) {
      // eslint-disable-next-line no-await-in-loop -- one after the other
      await executeAgentTool(asked, {}, id, env);
    }
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('doesn’t count a refusal the model can’t do anything about as a failed edit', async () => {
    const env = envWith();
    const error = { code: 'NOT_AVAILABLE', message: 'Supabase is paused.' };
    await executeAgentTool(
      tool(() => Promise.resolve({ ok: false, error: { ...error, final: true } })),
      {},
      'a',
      env,
    );
    expect(env.state).toMatchObject({ failedEdits: 0, failedEdit: null });
    await executeAgentTool(
      tool(() => Promise.resolve({ ok: false, error: { code: 'BAD_INPUT', message: 'No.' } }), {
        name: 'change_database',
      }),
      {},
      'b',
      env,
    );
    expect(env.state.failedEdits).toBe(1);
  });
});
