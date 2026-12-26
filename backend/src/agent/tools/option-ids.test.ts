import {
  type AgentUIMessage,
  BACKEND_ANSWERED_OPTION,
  BACKEND_CONNECTED_OPTION,
  type OptionsPromptData,
  OptionsPromptSchema,
} from '@repo/shared/agent';
import { alternativeOptionId, mergeProjectIntent } from '@repo/shared/app';
import { MAKE_REAL_PUBLISH_OPTION } from '@repo/shared/publish';
import { describe, expect, it, vi } from 'vitest';
import type { AgentTool } from '../../chat/tools/agent-tool.interface';
import { PresentOptionsTool } from '../../chat/tools/present-options.tool';
import { agreesToCost, BACKEND_COST_YES, costAsk } from '../../chat/tools/shared/backend-cost';
import { CONTINUE_FIRST_BUILD_ID, MAKE_REAL_ID } from '../runner/status-answers';
import { emptyRunToolState, executeAgentTool, type ToolRunEnv } from './ai-sdk-adapter';
import { isReservedOptionId } from './option-ids';

const OURS = [
  BACKEND_COST_YES,
  BACKEND_CONNECTED_OPTION,
  BACKEND_ANSWERED_OPTION,
  MAKE_REAL_ID,
  MAKE_REAL_PUBLISH_OPTION,
  CONTINUE_FIRST_BUILD_ID,
  'app-keep-request',
  alternativeOptionId(mergeProjectIntent(undefined, 'A booking app')),
];

/** The question the owner sees when the model calls `present_options`. */
async function presented(options: { id: string; label: string }[]): Promise<OptionsPromptData> {
  const write = vi.fn<(part: { type: string; data?: unknown }) => void>();
  const env: ToolRunEnv = {
    context: { project: { id: 'p', contentVersion: 1 } } as never,
    writer: { write, merge: vi.fn<() => void>(), onError: undefined },
    state: emptyRunToolState(),
    assistantMessageId: 'r',
    explicitPublishIntent: false,
    liveUrl: null,
    preApproved: new Set(),
    onMutation: vi.fn<ToolRunEnv['onMutation']>(),
  };
  await executeAgentTool(
    new PresentOptionsTool() as AgentTool,
    { question: 'Pick a colour', options, purpose: 'backend-cost' },
    'call',
    env,
  );
  const part = write.mock.calls.map(([written]) => written).find((p) => p.type === 'data-options')!;
  return OptionsPromptSchema.parse(part.data);
}

const reply = (data: OptionsPromptData) =>
  ({ id: 'a', role: 'assistant', parts: [{ type: 'data-options', data }] }) as AgentUIMessage;
const tap = (optionId: string) =>
  ({ id: 'u', role: 'user', parts: [], metadata: { optionId } }) as unknown as AgentUIMessage;

describe('option ids that make a run do something (EB9.3)', () => {
  it.each(OURS)('%s is never the model’s to give', async (id) => {
    expect(isReservedOptionId(id)).toBe(true);
    const question = await presented([
      { id, label: 'Blue' },
      { id: 'choice-1', label: 'Red' },
      { id: `${id} `, label: 'Green' },
    ]);
    const ids = question.options.map((option) => option.id);
    expect(ids).toEqual(['choice-1-b', 'choice-1', 'choice-3']);
    expect(question.options.map((option) => option.label)).toEqual(['Blue', 'Red', 'Green']);
  });

  it('leaves the model’s own ids alone', async () => {
    const { options } = await presented([
      { id: 'blue', label: 'Blue' },
      { id: 'red', label: 'Red' },
    ]);
    expect(options.map((option) => option.id)).toEqual(['blue', 'red']);
  });

  it('agrees to a cost only on the question our own code wrote', async () => {
    const asked = costAsk('Pool Pros').part.data as OptionsPromptData;
    expect(agreesToCost(tap(BACKEND_COST_YES), reply(asked))).toBe(true);
    expect(agreesToCost(tap('backend-cost-no'), reply(asked))).toBe(false);

    const colours = await presented([
      { id: BACKEND_COST_YES, label: 'Blue' },
      { id: 'red', label: 'Red' },
    ]);
    expect(colours.purpose).toBeUndefined();
    expect(agreesToCost(tap(BACKEND_COST_YES), reply(colours))).toBe(false);
    // Even with the id in it: the question isn't ours.
    const forged = { ...colours, options: asked.options };
    expect(agreesToCost(tap(BACKEND_COST_YES), reply(forged))).toBe(false);
    expect(agreesToCost(tap(BACKEND_COST_YES), null)).toBe(false);
  });
});
