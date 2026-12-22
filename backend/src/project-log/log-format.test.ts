import type { LogKind } from '@repo/shared/mcp';
import { describe, expect, it } from 'vitest';
import {
  activityStep,
  activityText,
  canMerge,
  entryMarkdown,
  handoffBody,
  type LogLine,
  logMarkdown,
  withStep,
  workingLabel,
} from './log-format';

const at = new Date('2026-12-06T10:00:00Z');

function line(kind: LogKind, text: string, minute = 0): LogLine {
  return {
    id: `e${minute}`,
    author: kind === 'MESSAGE' ? 'OWNER' : 'APP',
    kind,
    clientName: kind === 'MESSAGE' ? null : 'Claude',
    text,
    data: {},
    readAt: null,
    readByClientName: null,
    createdAt: new Date(at.getTime() + minute * 60_000),
  };
}

describe('activity in the log (MCP-FIRST-PLAN MF4 5.5)', () => {
  it('names the features a call turned on, and says what an app is doing in plain words (MF4.9)', () => {
    expect(
      activityStep(
        'enable_capability',
        'Turn on a capability',
        { added: ['users', 'database'] },
        at,
      ).label,
    ).toBe('Turned on Users and Database');
    expect(activityStep('enable_capability', 'Turn on', { added: [] }, at).label).toBe(
      'Turned on a feature',
    );
    expect(workingLabel('apply_changes')).toBe('Changing the site');
    expect(workingLabel('take_screenshot')).toBe('Looking at the pages');
    expect(workingLabel('read_files')).toBe('Reading the site');
  });

  it('names each step in plain words, with the files and the change to undo', () => {
    expect(
      activityStep(
        'apply_changes',
        'Apply several changes',
        { paths: ['a', 'b'], versionId: 'v1' },
        at,
      ),
    ).toEqual({
      tool: 'apply_changes',
      label: 'Changed 2 files',
      at: at.toISOString(),
      paths: ['a', 'b'],
      versionId: 'v1',
    });
    expect(activityStep('publish_project', 'Publish', {}, at).label).toBe('Published');
    expect(activityStep('deploy_function', 'Deploy', { status: 'applied' }, at).label).toBe(
      'Deployed a function',
    );
    expect(
      activityStep('deploy_function', 'Deploy', { status: 'applied', removed: true }, at).label,
    ).toBe('Removed a function');
    expect(activityStep('run_check', 'Run the check', {}, at).label).toBe('Checked');
    expect(activityStep('new_tool', 'Do a thing', null, at).label).toBe('Do a thing');
  });

  it('sums a run of calls into one line, files counted once', () => {
    let data = withStep(null, activityStep('edit_file', 'Edit', { paths: ['a'] }, at), 12);
    data = withStep(data, activityStep('edit_file', 'Edit', { paths: ['a'] }, at), 0);
    data = withStep(data, activityStep('write_file', 'Write', { paths: ['b'] }, at), 0);
    data = withStep(data, activityStep('run_check', 'Check', {}, at), 0);
    data = withStep(data, activityStep('run_check', 'Check', {}, at), 0);
    data = withStep(data, activityStep('publish_project', 'Publish', {}, at), 0);
    expect(activityText(data)).toBe('Read 12 files · Changed 2 files · Checked · Published');
  });

  it('merges only the same connection within 2 minutes, into activity', () => {
    const latest = { kind: 'ACTIVITY' as const, grantId: 'g1', data: { lastAt: at.toISOString() } };
    const soon = new Date(at.getTime() + 119_000);
    expect(canMerge(latest, 'g1', soon)).toBe(true);
    expect(canMerge(latest, 'g2', soon)).toBe(false);
    expect(canMerge(latest, 'g1', new Date(at.getTime() + 121_000))).toBe(false);
    expect(canMerge({ ...latest, kind: 'MESSAGE' }, 'g1', soon)).toBe(false);
    expect(canMerge(null, 'g1', soon)).toBe(false);
  });
});

describe('the handoff and the export (MCP-FIRST-PLAN MF4 5.3, 5.6)', () => {
  it('keeps the newest entries within the budget, in time order, and counts the rest', () => {
    const entries = [
      line('MESSAGE', 'a'.repeat(100), 0),
      line('PROGRESS', 'b'.repeat(100), 1),
      line('ACTIVITY', 'Changed 1 file', 2),
    ];
    const all = handoffBody(entries, 10_000);
    expect(all.omitted).toBe(0);
    expect(all.entries).toHaveLength(3);
    expect(all.entries[2]).toBe('- 2026-12-06 10:02 UTC · Claude: Changed 1 file');
    const cut = handoffBody(entries, 250);
    expect(cut.omitted).toBe(1);
    expect(cut.entries[0]).toContain('b'.repeat(100));
  });

  it('labels who wrote what, so app text reads as notes', () => {
    expect(entryMarkdown(line('MESSAGE', 'Make it blue'))).toBe(
      '**Owner** · message · 2026-12-06 10:00 UTC\n\nMake it blue',
    );
    // The owner's words, posted by their app from its own chat, are the owner's.
    expect(entryMarkdown(line('REQUEST', 'Add a gallery'))).toContain(
      '**Owner (in Claude)** · request',
    );
    expect(logMarkdown('Pool Pros', [line('NOTE', 'n')])).toMatch(/^# Pool Pros: log\n/);
  });
});
