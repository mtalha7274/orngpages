import type { AgentTool, ToolResult } from '../../chat/tools/agent-tool.interface';
import type { RunToolState } from './ai-sdk-adapter';

const STOPPED: ToolResult = {
  ok: false,
  error: {
    code: 'STOPPED',
    message: 'This turn was stopped before the call ran. Nothing changed.',
  },
};

/**
 * Runs one tool call of a turn. Reads run straight away; every other call waits for the one before it (B9.2.6). Once
 * the turn is stopped or cut off, a call still waiting never runs: six edits queued behind each other were all saved
 * after the owner pressed Stop.
 */
export function callInTurn(
  agentTool: Pick<AgentTool, 'kind'>,
  state: RunToolState,
  signal: AbortSignal | undefined,
  execute: () => Promise<ToolResult>,
): Promise<ToolResult> {
  const start = () => (signal?.aborted ? Promise.resolve(STOPPED) : execute());
  const result = agentTool.kind === 'read' ? start() : state.sequence.then(start);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  if (agentTool.kind !== 'read') {
    state.sequence = settled;
  }
  state.openCalls.add(settled);
  void settled.then(() => state.openCalls.delete(settled));
  return result;
}

/**
 * Waits for the calls already running. A stopped turn's model stream ends at once, but a tool that has started (a save,
 * SQL on the owner's database) finishes: the run mustn't be released, and the next one started, while it still writes.
 * No time limit on purpose.
 */
export async function callsSettled(state: RunToolState): Promise<void> {
  while (state.openCalls.size > 0) {
    // eslint-disable-next-line no-await-in-loop -- a call may have started while the others were waited for
    await Promise.all(state.openCalls);
  }
}
