import { describe, expect, it, vi } from 'vitest';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import { emptyRunToolState } from './ai-sdk-adapter';
import { callInTurn, callsSettled } from './tool-calls';

const edit = { kind: 'mutate' } as const;
const read = { kind: 'read' } as const;

/** A tool that has started and ends when told to. */
function slowTool() {
  let finish!: () => void;
  const execute = vi.fn<() => Promise<ToolResult>>(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true });
      }),
  );
  return { execute, finish: () => finish() };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('tool calls and Stop', () => {
  it('runs changes one after another and reads at once', async () => {
    const state = emptyRunToolState();
    const first = slowTool();
    const second = slowTool();
    const look = slowTool();
    void callInTurn(edit, state, undefined, first.execute);
    void callInTurn(edit, state, undefined, second.execute);
    void callInTurn(read, state, undefined, look.execute);
    await tick();
    expect(first.execute).toHaveBeenCalled();
    expect(look.execute).toHaveBeenCalled();
    expect(second.execute).not.toHaveBeenCalled();
    first.finish();
    await tick();
    expect(second.execute).toHaveBeenCalled();
  });

  it('never runs a call that was still waiting when the owner pressed Stop', async () => {
    const state = emptyRunToolState();
    const stop = new AbortController();
    const running = slowTool();
    const waiting = slowTool();
    const done = callInTurn(edit, state, stop.signal, running.execute);
    const skipped = callInTurn(edit, state, stop.signal, waiting.execute);
    await tick();
    stop.abort();
    running.finish();
    await expect(done).resolves.toEqual({ ok: true });
    await expect(skipped).resolves.toMatchObject({ ok: false, error: { code: 'STOPPED' } });
    expect(waiting.execute).not.toHaveBeenCalled();
  });

  it('waits for a call that is already running, a failing one too', async () => {
    const state = emptyRunToolState();
    const stop = new AbortController();
    const running = slowTool();
    void callInTurn(edit, state, stop.signal, running.execute);
    const failing = callInTurn(read, state, stop.signal, () => Promise.reject(new Error('gone')));
    await expect(failing).rejects.toThrow('gone');
    await tick();
    stop.abort();
    const settled = vi.fn<() => void>();
    const waiting = callsSettled(state).then(settled);
    await tick();
    expect(settled).not.toHaveBeenCalled();
    running.finish();
    await waiting;
    expect(state.openCalls.size).toBe(0);
  });
});
