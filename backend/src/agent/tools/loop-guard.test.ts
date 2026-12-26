import type { AgentTool } from '../../chat/tools/agent-tool.interface';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  emptyRunToolState,
  executeAgentTool,
  activeToolNames,
  MAX_PHOTO_SEARCHES,
  type ToolRunEnv,
} from './ai-sdk-adapter';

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

const execute = vi.fn<AgentTool['execute']>(() => Promise.resolve({ ok: true }));
const plan: AgentTool = {
  name: 'update_plan',
  description: '',
  input: z.object({ items: z.array(z.string()) }),
  kind: 'ui',
  label: () => 'Planning',
  execute,
};

const post = (summary: string) => ({ records: [{ id: 'a', values: { summary } }] });

describe('loop guard (AI-COST-PLAN Q1.1)', () => {
  it('caps MVP photo research at two searches, then preserves implementation and verification tools', async () => {
    const env = envWith();
    env.state.firstBuild = true;
    const search = vi.fn<AgentTool['execute']>(() => Promise.resolve({ ok: true }));
    const photos: AgentTool = {
      ...plan,
      name: 'search_stock_photos',
      kind: 'read',
      execute: search,
    };
    await executeAgentTool(photos, { items: ['first'] }, 'a', env);
    await executeAgentTool(photos, { items: ['second'] }, 'b', env);
    expect((await executeAgentTool(photos, { items: ['third'] }, 'c', env)).ok).toBe(false);
    expect(search).toHaveBeenCalledTimes(2);
    expect(
      activeToolNames(
        ['search_stock_photos', 'write_files', 'verify_project', 'check_site'],
        env.state,
      ),
    ).toEqual(['write_files', 'verify_project', 'check_site']);
    expect(env.state.cutOff).toBeNull();
  });

  it('bounds different photo queries and leaves build tools available', async () => {
    const env = envWith();
    const search = vi.fn<AgentTool['execute']>(() => Promise.resolve({ ok: true }));
    const photos: AgentTool = {
      ...plan,
      name: 'search_stock_photos',
      kind: 'read',
      execute: search,
    };
    for (let i = 0; i < MAX_PHOTO_SEARCHES + 10; i++) {
      // oxlint-disable-next-line no-await-in-loop -- Exercise ordered budget consumption across distinct queries.
      await executeAgentTool(photos, { items: [`different query ${i}`] }, `photo-${i}`, env);
    }
    expect(search).toHaveBeenCalledTimes(MAX_PHOTO_SEARCHES);
    expect(activeToolNames(['search_stock_photos', 'write_files', 'read_file'], env.state)).toEqual(
      ['write_files', 'read_file'],
    );
    expect(env.state.cutOff).toBeNull();
  });
  it('refuses a repeated call, then cuts the turn off after two refusals', async () => {
    const env = envWith();
    const input = { items: ['a'] };
    expect((await executeAgentTool(plan, input, 'c1', env)).ok).toBe(true);
    const second = await executeAgentTool(plan, input, 'c2', env);
    expect(second.ok).toBe(false);
    expect(!second.ok && second.error.code).toBe('REPEATED_CALL');
    await executeAgentTool(plan, input, 'c3', env);
    expect(env.state.cutOff).toBeNull();
    await executeAgentTool(plan, input, 'c4', env);
    expect(env.state.cutOff).toBe('loop');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('tells a repeat of a failed call that it failed, never that it is done (AGENT-QUALITY-PLAN AQ1.4)', async () => {
    const env = envWith();
    const failing: AgentTool = {
      ...plan,
      name: 'edit_files',
      kind: 'mutate',
      execute: () =>
        Promise.resolve({
          ok: false,
          error: { code: 'EDIT_FAILED', message: "The text to replace wasn't found." },
        }),
    };
    const input = { items: ['x'] };
    await executeAgentTool(failing, input, 'c1', env);
    const again = await executeAgentTool(failing, input, 'c2', env);
    expect(!again.ok && again.error.code).toBe('REPEATED_FAILED_CALL');
    expect(!again.ok && again.error.message).toContain("wasn't found");
    expect(!again.ok && again.error.message).not.toContain('worked');
  });

  it('tells a changed `summary` or `reason` in the owner’s data from new wording for the same call', async () => {
    const env = envWith();
    const save = vi.fn<AgentTool['execute']>(() => Promise.resolve({ ok: true }));
    const records: AgentTool = {
      ...plan,
      name: 'update_records',
      input: z.looseObject({}),
      kind: 'action',
      execute: save,
    };
    const call = (input: object, id: string) => executeAgentTool(records, input, id, env);
    await call({ ...post('Old'), reason: 'they asked' }, 'c1');
    expect((await call({ ...post('New'), reason: 'they asked' }, 'c2')).ok).toBe(true);
    expect((await call({ ...post('New'), reason: 'said another way' }, 'c3')).ok).toBe(false);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('treats a different input as a new call', async () => {
    const env = envWith();
    await executeAgentTool(plan, { items: ['a'] }, 'c1', env);
    expect((await executeAgentTool(plan, { items: ['b'] }, 'c2', env)).ok).toBe(true);
  });
});
