import type { AgentUIMessagePart } from '@repo/shared/agent';
import type { CodeVersionDto } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { changeSetIdsOf, codeChangesHref, firstChangedFile } from './code-link';
import { locksWithout, unlockFollowUp } from './unlock';

describe('Unlock card (CE1.13.5)', () => {
  it('words the follow-up, folders by name', () => {
    expect(unlockFollowUp(['src/sections/Hero.tsx'])).toBe(
      'I unlocked src/sections/Hero.tsx. Go ahead.',
    );
    expect(unlockFollowUp(['src/a.tsx', 'src/b.tsx', 'src/ui/'])).toBe(
      'I unlocked src/a.tsx, src/b.tsx and the src/ui folder. Go ahead.',
    );
  });

  it('removes only the card locks, or says none are left', () => {
    expect(locksWithout(['src/a.tsx', 'src/ui/'], ['src/ui/'])).toEqual(['src/a.tsx']);
    expect(locksWithout(['src/a.tsx'], ['src/ui/'])).toBeNull();
  });
});

const version = (
  id: string,
  paths: string[],
  revertedAt: string | null = null,
): CodeVersionDto => ({
  id,
  source: 'AI',
  summary: '',
  paths,
  createdAt: '2026-11-05T00:00:00.000Z',
  revertedAt,
});

const step = (changeSetId: string | null, undone = false): AgentUIMessagePart => ({
  type: 'data-step',
  data: {
    toolCallId: `t-${changeSetId}`,
    label: 'x',
    status: 'done',
    summary: null,
    changeSetId,
    affectedSectionIds: [],
    before: null,
    after: null,
    undone,
  },
});

describe('See the code (CE1.14)', () => {
  it('opens the first changed source file of the run', () => {
    const ids = changeSetIdsOf([step(null), step('v1'), step('v1'), step('v2', true), step('v3')]);
    expect(ids).toEqual(['v1', 'v3']);
    const versions = [
      version('v3', ['src/sections/Hero.tsx']),
      version('v1', ['site.json', 'src/App.tsx', 'src/pages/Home.tsx']),
    ];
    expect(firstChangedFile(ids, versions)).toBe('src/pages/Home.tsx');
    expect(firstChangedFile(['v1'], [version('v1', ['theme.json'])])).toBe('theme.json');
    expect(
      firstChangedFile(['v1'], [version('v1', ['src/a.tsx'], '2026-11-05T01:00:00.000Z')]),
    ).toBeNull();
    expect(firstChangedFile(['records-1'], versions)).toBeNull();
    expect(codeChangesHref('p1', 'src/a b.tsx')).toBe(
      '/projects/p1/code?file=src%2Fa%20b.tsx&changes=1',
    );
  });
});
