import { agentDataPartSchemas } from '@repo/shared/agent';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  emptyRunToolState,
  executeAgentTool,
  type ToolRunEnv,
} from '../../../agent/tools/ai-sdk-adapter';
import type { ToolResult } from '../agent-tool.interface';
import { BACKEND_CHAT_TOOLS } from './backend-chat.tools';

const CHANGE_ID = '019e0000-0000-7000-8000-0000000000aa';

/** Runs one of the chat's Supabase tools with a given result; what the owner sees, and whether the turn ends. */
async function asks(name: string, result: ToolResult, input: Record<string, unknown> = {}) {
  const spec = BACKEND_CHAT_TOOLS.find((row) => row.name === name)!;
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
    { ...spec, description: '', input: z.looseObject({}), execute: () => Promise.resolve(result) },
    input,
    'call',
    env,
  );
  const cards = write.mock.calls
    .map(([part]) => part)
    .filter((part) => part.type === 'data-backend' || part.type === 'data-options');
  return { cards, ends: env.state.presentedOptions };
}

describe('what the chat’s Supabase tools ask the owner (EB9.3)', () => {
  it('shows the button to connect, and stops', async () => {
    const connect = { cards: [{ type: 'data-backend', data: { kind: 'connect' } }], ends: true };
    expect(await asks('create_backend', { ok: true, status: 'needs-approval' })).toMatchObject(
      connect,
    );
    // Someone on the team: the card says who can.
    expect(
      await asks('create_backend', {
        ok: false,
        error: { code: 'FORBIDDEN_RIGHT', message: 'No' },
      }),
    ).toMatchObject(connect);
    expect(await asks('create_backend', { ok: true, status: 'ready' })).toEqual({
      cards: [],
      ends: false,
    });
  });

  it('asks before Supabase bills for it, with the only answer that agrees', async () => {
    const { cards, ends } = await asks('create_backend', {
      ok: true,
      status: 'needs-agreement',
      organization: 'Pool Pros',
    });
    expect(ends).toBe(true);
    expect(cards).toMatchObject([
      { data: { options: [{ id: 'backend-cost-yes' }, { id: 'backend-cost-no' }] } },
    ]);
    expect(agentDataPartSchemas.options.safeParse(cards[0]!.data).success).toBe(true);
    expect(JSON.stringify(cards)).toContain('Pool Pros');
  });

  it('shows a waiting change and goes on', async () => {
    const { cards, ends } = await asks(
      'change_database',
      { ok: true, status: 'waiting', changeId: CHANGE_ID },
      { summary: 'Removes the notes' },
    );
    expect(ends).toBe(false);
    expect(cards).toMatchObject([
      { data: { kind: 'change', changeId: CHANGE_ID, title: 'Removes the notes' } },
    ]);
    expect(agentDataPartSchemas.backend.safeParse(cards[0]!.data).success).toBe(true);
    expect((await asks('change_database', { ok: true, status: 'applied' })).cards).toEqual([]);
  });
});
