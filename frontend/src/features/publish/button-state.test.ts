import { describe, expect, it } from 'vitest';
import { changesSincePublish, publishButtonState } from './button-state';

const base = {
  status: 'DRAFT' as const,
  contentVersion: 3,
  liveContentVersion: null as number | null,
};

describe('publishButtonState', () => {
  it('shows Publish before the first deploy', () => {
    expect(publishButtonState(base, false)).toBe('publish');
  });

  it('shows Publish again once taken offline, regardless of versions', () => {
    expect(
      publishButtonState({ ...base, status: 'UNPUBLISHED', liveContentVersion: 3 }, false),
    ).toBe('publish');
  });

  it('offers a publish when the draft is ahead of what is live', () => {
    expect(publishButtonState({ ...base, status: 'PUBLISHED', liveContentVersion: 1 }, false)).toBe(
      'update',
    );
  });

  it('disables Publish once live matches the draft', () => {
    expect(publishButtonState({ ...base, status: 'PUBLISHED', liveContentVersion: 3 }, false)).toBe(
      'up-to-date',
    );
  });

  it('shows Publishing while a deployment is in progress, overriding everything else', () => {
    expect(publishButtonState({ ...base, status: 'PUBLISHED', liveContentVersion: 3 }, true)).toBe(
      'publishing',
    );
  });
});

describe('changesSincePublish', () => {
  it('is zero before the first publish', () => {
    expect(changesSincePublish(base)).toBe(0);
  });

  it('counts the version gap since the last publish', () => {
    expect(changesSincePublish({ contentVersion: 5, liveContentVersion: 2 })).toBe(3);
  });
});
