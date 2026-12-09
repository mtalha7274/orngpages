import { describe, expect, it } from 'vitest';
import {
  ParentToPreviewMessageSchema,
  previewMessage,
  PreviewToParentMessageSchema,
} from './index';

describe('preview protocol', () => {
  it('builds and validates messages in both directions', () => {
    expect(
      PreviewToParentMessageSchema.safeParse(previewMessage('preview:ready', {})).success,
    ).toBe(true);
    expect(
      ParentToPreviewMessageSchema.safeParse(
        previewMessage('preview:highlight', { sectionIds: ['s1'], scroll: true }),
      ).success,
    ).toBe(true);
  });

  it('rejects messages from other sources or versions', () => {
    const message = previewMessage('preview:ready', {});
    expect(
      PreviewToParentMessageSchema.safeParse({ ...message, source: 'someone-else' }).success,
    ).toBe(false);
    expect(PreviewToParentMessageSchema.safeParse({ ...message, v: 2 }).success).toBe(false);
  });

  it('rejects a message whose payload has the wrong shape (F8.8.1)', () => {
    const message = previewMessage('preview:highlight', { sectionIds: ['s1'], scroll: true });
    expect(
      ParentToPreviewMessageSchema.safeParse({
        ...message,
        payload: { sectionIds: 'not-an-array', scroll: true },
      }).success,
    ).toBe(false);
    expect(
      ParentToPreviewMessageSchema.safeParse({ ...message, type: 'preview:unknown' }).success,
    ).toBe(false);
  });

  it('validates select mode and the section-picked/error round trip (F8.5, F8.7.1)', () => {
    expect(
      ParentToPreviewMessageSchema.safeParse(
        previewMessage('preview:set-select-mode', { enabled: true }),
      ).success,
    ).toBe(true);
    expect(
      PreviewToParentMessageSchema.safeParse(
        previewMessage('preview:section-clicked', { sectionId: 's1', type: 'hero', label: 'Hero' }),
      ).success,
    ).toBe(true);
    expect(
      PreviewToParentMessageSchema.safeParse(previewMessage('preview:select-mode-exited', {}))
        .success,
    ).toBe(true);
    expect(
      PreviewToParentMessageSchema.safeParse(
        previewMessage('preview:error', { type: 'hero', variant: 'split-image', message: 'boom' }),
      ).success,
    ).toBe(true);
  });
});
