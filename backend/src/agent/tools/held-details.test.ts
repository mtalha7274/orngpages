import type { AgentTool } from '../../chat/tools/agent-tool.interface';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { emptyRunToolState, executeAgentTool, type ToolRunEnv } from './ai-sdk-adapter';

const write = vi.fn<(part: unknown) => void>();

function envWith(): ToolRunEnv {
  write.mockClear();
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
    writer: { write, merge: vi.fn<() => void>(), onError: undefined },
    state: emptyRunToolState(),
    assistantMessageId: 'r',
    explicitPublishIntent: false,
    liveUrl: null,
    preApproved: new Set(),
    onMutation: vi.fn<ToolRunEnv['onMutation']>(),
  };
}

const form = {
  title: 'A few details',
  fields: [{ key: 'bankDetails', label: 'Bank transfer details', type: 'text', required: false }],
};
const details: AgentTool = {
  name: 'request_details',
  description: '',
  input: z.object({}).passthrough(),
  kind: 'ui',
  label: () => 'Asking for your details…',
  execute: () => Promise.resolve({ ok: true, ...form }),
};

describe('a details form during a build (PROTOTYPE-QUALITY-PLAN PQ1.11)', () => {
  it('a first build keeps building: the form is held for the end, and the model is told so', async () => {
    const env = envWith();
    env.state.firstBuild = true;
    const result = await executeAgentTool(details, {}, 'call-1', env);
    expect(env.state.presentedOptions).toBe(false);
    expect(env.state.heldDetails).toMatchObject({
      formId: 'details-call-1',
      title: 'A few details',
    });
    expect(write).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'data-details' }));
    expect(result).toMatchObject({ ok: true, next: expect.stringContaining('keep building now') });
  });

  it('after the first build, the form ends the turn as before', async () => {
    const env = envWith();
    await executeAgentTool(details, {}, 'call-2', env);
    expect(env.state.presentedOptions).toBe(true);
    expect(env.state.heldDetails).toBeNull();
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'data-details', id: 'details-call-2' }),
    );
  });
});
