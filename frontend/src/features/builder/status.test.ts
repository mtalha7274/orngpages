import { describe, expect, it } from 'vitest';
import { buildProject } from '@/test/fixtures';
import { builderStatus } from './status';

describe('builderStatus', () => {
  it('is draft when the site has never been published', () => {
    expect(builderStatus(buildProject({ liveContentVersion: null }))).toBe('draft');
  });

  it('is live when the live version matches the current content version', () => {
    expect(builderStatus(buildProject({ contentVersion: 3, liveContentVersion: 3 }))).toBe('live');
  });

  it('is live-unpublished once content changes past the last publish', () => {
    expect(builderStatus(buildProject({ contentVersion: 4, liveContentVersion: 3 }))).toBe(
      'live-unpublished',
    );
  });
});
