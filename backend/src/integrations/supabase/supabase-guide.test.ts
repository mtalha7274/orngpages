import type { FunctionAccess } from '@repo/shared/backend';
import { describe, expect, it } from 'vitest';
import { checkDatabaseChange } from './gate/check-change';
import { checkFunction } from './gate/check-function';
import {
  SAMPLE_FILES,
  SAMPLE_SCHEDULED,
  SAMPLE_SIGNED_IN,
  SAMPLE_STAFF,
  SAMPLE_TABLES,
  SAMPLE_WEBHOOK,
  supabaseGuide,
} from './supabase-guide';

describe('the Supabase guide (EB4.8)', () => {
  it.each([
    ['tables', SAMPLE_TABLES],
    ['staff', SAMPLE_STAFF],
    ['files', SAMPLE_FILES],
  ])('shows SQL the gate runs without a question: %s', async (_name, sql) => {
    expect(await checkDatabaseChange(sql)).toMatchObject({ refusals: [], risks: [] });
    expect(supabaseGuide()).toContain(sql);
  });

  it.each<[FunctionAccess, string]>([
    ['signed-in', SAMPLE_SIGNED_IN],
    ['webhook', SAMPLE_WEBHOOK],
    ['schedule', SAMPLE_SCHEDULED],
  ])('shows a function that can be deployed as "%s"', async (access, code) => {
    const { refusals } = await checkFunction(
      'sample',
      access,
      new Map([['supabase/functions/sample/index.ts', code]]),
    );
    expect(refusals).toEqual([]);
    expect(supabaseGuide()).toContain(code);
  });

  it('is the same for our own chat, in its own words (EB9.4)', () => {
    const chat = supabaseGuide(true, true);
    for (const sample of [SAMPLE_TABLES, SAMPLE_STAFF, SAMPLE_FILES, SAMPLE_WEBHOOK])
      expect(chat).toContain(sample);
    expect(chat).toContain('a card in this chat');
  });

  it('never names our own data hooks', () => {
    expect(supabaseGuide()).not.toMatch(/useQuery|useMutation|useAuth|app\/auth\.json/);
  });
});
