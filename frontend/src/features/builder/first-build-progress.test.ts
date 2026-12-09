import { type BuildStatusData, buildStatusLine } from '@repo/shared/agent';
import { describe, expect, it } from 'vitest';
import { appSavedFiles, canvasRows } from './FirstBuildProgress';

const at = (phase: BuildStatusData['phase'], extra: Partial<BuildStatusData> = {}) =>
  ({ phase, kind: 'app', firstBuild: true, ...extra }) satisfies BuildStatusData;

describe('honest build progress (BUILDER-ENHANCEMENTS J9)', () => {
  it('says a refused first draft and the try under way in plain words', () => {
    expect(buildStatusLine(at('fix', { attempt: 2, maxAttempts: 4, problems: 3 }))).toBe(
      'The first draft had 3 problems. Fixing them, try 2 of 4',
    );
    expect(buildStatusLine(at('fix', { attempt: 3 }))).toBe(
      'The first draft had a few problems. Fixing them, try 3',
    );
    expect(buildStatusLine(at('write'))).toBe('Writing your app');
    expect(buildStatusLine(at('data', { samples: 'products', kind: 'store' }))).toBe(
      'Adding sample products',
    );
  });

  it('never ticks a refused write, and ticks a write only once it saved', () => {
    const log = [at('plan'), at('write'), at('fix', { attempt: 2, problems: 3 })];
    expect(canvasRows(log, true).map((row) => [row.label, row.state])).toEqual([
      ['Planned your app', 'done'],
      ["The first draft didn't pass its checks", 'retry'],
      ['The first draft had 3 problems. Fixing them, try 2', 'current'],
    ]);
    const saved = [...log, at('saved'), at('check')];
    expect(canvasRows(saved, true).map((row) => [row.label, row.state])).toEqual([
      ['Planned your app', 'done'],
      ["The first draft didn't pass its checks", 'retry'],
      ['Fixed the problems', 'done'],
      ['Checking it in a browser', 'current'],
    ]);
  });

  it('has no em dashes in what the owner reads', () => {
    const phases: BuildStatusData['phase'][] = [
      'plan',
      'write',
      'fix',
      'saved',
      'data',
      'check',
      'finish',
    ];
    for (const phase of phases) {
      expect(buildStatusLine(at(phase))).not.toMatch(/\u2014/);
    }
  });
});

/** A log entry for one step of the owner's AI. */
const entry = (tool: string, versionId?: string) =>
  ({
    id: tool,
    author: 'APP',
    kind: 'ACTIVITY',
    clientName: 'Codex',
    text: '',
    data: { steps: [{ tool, label: tool, at: '2026-12-06T10:00:00.000Z', versionId }] },
    readAt: null,
    readBy: null,
    createdAt: '2026-12-06T10:00:00.000Z',
  }) as const;

describe("the owner's own AI's first build (MCP-FIRST-PLAN MF4.12)", () => {
  it('counts only a saved change to the files, not a project made or a feature turned on', () => {
    expect(appSavedFiles([entry('create_project'), entry('enable_capability')])).toBe(false);
    expect(appSavedFiles([entry('write_file')])).toBe(false);
    expect(appSavedFiles([entry('apply_changes', 'v1')])).toBe(true);
    expect(appSavedFiles(undefined)).toBe(false);
  });
});
