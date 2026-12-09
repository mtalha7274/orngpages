import type { CodeVersionDto } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { lastChangeTo, versionBefore, VERSIONS_LISTED } from './ai-changes';

const version = (
  id: string,
  paths: string[],
  revertedAt: string | null = null,
): CodeVersionDto => ({
  id,
  source: 'AI',
  summary: id,
  paths,
  createdAt: '2026-11-05T10:00:00.000Z',
  revertedAt,
});

describe('the Show changes picker (CE1.14)', () => {
  const versions = [version('v3', ['a']), version('v2', ['b'], '2026-11-05'), version('v1', ['a'])];

  it('compares against the version just before the one picked', () => {
    expect(versionBefore(versions, 'v3')).toBe('v2');
    expect(versionBefore(versions, 'v1')).toBeNull();
    expect(versionBefore(versions, 'missing')).toBeUndefined();
  });

  it("can't tell what came before the oldest of a full list", () => {
    const full = Array.from({ length: VERSIONS_LISTED }, (_, index) => version(`v${index}`, []));
    expect(versionBefore(full, `v${VERSIONS_LISTED - 1}`)).toBeUndefined();
  });

  it('finds the newest change to a file that is not undone', () => {
    expect(lastChangeTo(versions, 'a')?.id).toBe('v3');
    expect(lastChangeTo(versions, 'b')).toBeNull();
  });
});
