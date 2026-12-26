import { SUPABASE_TYPES_PATH } from '@repo/shared/backend';
import type { AgentUIMessage } from '@repo/shared/agent';
import type { ProjectRequirement } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import {
  asksForSupabase,
  backendFor,
  nearTimeZone,
  needsBackend,
  needsServer,
  requestBehind,
  runtimeOf,
} from './backend-needs';
import { BACKEND_LANE_TOOLS, laneTools } from './lanes';
import { projectOutline } from './planner';
import { firstBuildNotes } from './stages/plan';

const need = (
  capabilities: ProjectRequirement['capabilities'],
  description: string,
): ProjectRequirement => ({
  id: 'r',
  description,
  evidence: description,
  capabilities,
  essential: true,
});

const said = (id: string, text: string, optionId: string | null = null) =>
  ({
    id,
    role: 'user',
    parts: [{ type: 'text', text }],
    metadata: { optionId },
  }) as unknown as AgentUIMessage;

describe('what needs a backend (EXTERNAL-BACKEND-PLAN EB9.4)', () => {
  it.each<[ProjectRequirement['capabilities'], string, boolean, boolean]>([
    [['accounts', 'data'], 'Members sign in and save favourites', true, false],
    [['files'], 'Upload photos', true, false],
    [['pages'], 'A menu page', false, false],
    [['interactive'], 'A tip calculator', false, false],
    [['store'], 'An online store with a cart', false, false],
    [['store'], 'Customers pay with Stripe', true, true],
    [[], 'Send an SMS reminder the night before', true, true],
    [[], 'A daily report of new bookings', true, true],
    // Nothing here does this, Supabase or not: it stays "can't be made".
    [[], 'Control the garage door from the page', false, false],
  ])('%j %s', (capabilities, description, backend, server) => {
    expect(needsBackend(need(capabilities, description))).toBe(backend);
    expect(needsServer(need(capabilities, description))).toBe(server);
  });

  it('says what it is for, in the owner’s words', () => {
    expect(
      backendFor([
        need(['accounts', 'data'], 'Members area'),
        need(['pages', 'store'], 'Pay with Stripe'),
        need([], 'Text reminders: the night before'),
      ]),
    ).toBe('sign-in for your visitors, saving what they add, taking payments and text reminders');
    expect(backendFor([])).toBeNull();
  });

  it.each([
    ['Connect my Supabase', true],
    ['Use Supabase for the bookings', true],
    ['What is Supabase?', false],
    ['How much does Supabase cost?', false],
    ['Make the header blue', false],
  ])('%s', (text, asks) => {
    expect(asksForSupabase(text)).toBe(asks);
  });

  it('finds the request behind the message that only passes the owner’s part on', () => {
    const history = [
      said('1', 'A booking app with sign-in'),
      { id: '2', role: 'assistant', parts: [] } as unknown as AgentUIMessage,
      said('3', 'Supabase is connected. Carry on.', 'backend-connected'),
      said('4', 'Yes, make it', 'backend-cost-yes'),
    ];
    expect(requestBehind(history, '4')?.id).toBe('1');
    expect(requestBehind(history, '1')?.id).toBe('1');
    expect(requestBehind(history, 'gone')).toBeNull();
  });

  it.each([
    ['America/New_York', 'americas'],
    ['America/Sao_Paulo', 'americas'],
    ['Europe/London', 'emea'],
    ['Africa/Nairobi', 'emea'],
    ['Asia/Dubai', 'emea'],
    ['Asia/Karachi', 'apac'],
    ['Australia/Sydney', 'apac'],
    ['UTC', 'emea'],
    ['Mars/Base', 'emea'],
  ])('puts a project near %s', (zone, near) => {
    expect(nearTimeZone(zone)).toBe(near);
  });
});

describe('the tools of a lane (EB9.4)', () => {
  it('has none of theirs without their Supabase, and none of ours without ours', () => {
    const own = laneTools('build', { appTools: true, ownData: true, supabase: false });
    expect([...own]).toEqual(expect.arrayContaining(['add_collection', 'enable_capability']));
    expect([...own].filter((name) => BACKEND_LANE_TOOLS.build.includes(name))).toEqual([]);
    const theirs = laneTools('build', { appTools: false, ownData: false, supabase: true });
    expect([...theirs]).toEqual(
      expect.arrayContaining([...BACKEND_LANE_TOOLS.build, 'request_secret', 'write_files']),
    );
    expect(theirs.has('add_collection')).toBe(false);
    const neither = laneTools('build', { appTools: true, ownData: false, supabase: false });
    expect(neither.has('add_records')).toBe(false);
    expect(neither.has('enable_capability')).toBe(true);
  });

  it('only looks in the chat lane', () => {
    const tools = laneTools('quick', { appTools: false, ownData: false, supabase: true });
    expect(tools.has('get_backend')).toBe(true);
    for (const name of ['create_backend', 'change_database', 'deploy_function', 'set_up_sign_in'])
      expect(tools.has(name)).toBe(false);
  });

  it('tells the model what its app pages have behind them', () => {
    expect(runtimeOf({}, false)).toBe('off');
    expect(runtimeOf({ get_backend: 1 }, true)).toBe('supabase');
    expect(runtimeOf({}, true, true)).toBe('browser');
    expect(runtimeOf({}, true)).toBe('built-in');
  });
});

describe('the plan on their Supabase (EB9.4)', () => {
  it('reads their tables from the types Supabase writes', () => {
    const types = `export type Database = { public: { Tables: {
      bookings: {
        Row: { id: string; note: string | null }
        Insert: { id?: string; note?: string | null }
      }
    } } }`;
    expect(projectOutline('Slotly', new Map([[SUPABASE_TYPES_PATH, types]]))).toContain(
      'Tables: bookings (id, note)',
    );
    expect(projectOutline('Slotly', new Map())).toContain('Tables: none');
  });

  it('is built step by step, the tables before the screens', () => {
    const planned = { brief: 'b', steps: ['Set up the tables', 'Write the booking screen'] };
    const one = firstBuildNotes(planned as never, ['a', 'b']).join('\n');
    const steps = firstBuildNotes(planned as never, ['a', 'b'], null, false).join('\n');
    expect(steps).not.toBe(one);
    expect(steps).toContain('Set up the tables');
  });
});
