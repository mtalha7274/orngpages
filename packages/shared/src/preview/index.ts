import { z } from 'zod';
import { SitePreviewSchema } from '../page';

/** postMessage protocol between the dashboard and the preview iframe (FRONTEND-PLAN §6.2). */
export const PREVIEW_MESSAGE_SOURCE = 'orngpages-preview';
export const PREVIEW_PROTOCOL_VERSION = 1;

function envelope<TType extends string, TPayload extends z.ZodType>(
  type: TType,
  payload: TPayload,
) {
  return z.object({
    source: z.literal(PREVIEW_MESSAGE_SOURCE),
    v: z.literal(PREVIEW_PROTOCOL_VERSION),
    type: z.literal(type),
    payload,
  });
}

export const PreviewRenderPayloadSchema = SitePreviewSchema.extend({
  contentVersion: z.number().int().nonnegative(),
});
export type PreviewRenderPayload = z.infer<typeof PreviewRenderPayloadSchema>;

export const ParentToPreviewMessageSchema = z.discriminatedUnion('type', [
  envelope('preview:render', PreviewRenderPayloadSchema),
  envelope('preview:highlight', z.object({ sectionIds: z.array(z.string()), scroll: z.boolean() })),
  envelope('preview:set-select-mode', z.object({ enabled: z.boolean() })),
  /** Sections the AI is about to change (AGENT-PLAN A9.2): a soft shimmer + "The AI is working here" pill. */
  envelope('preview:editing', z.object({ sectionIds: z.array(z.string()) })),
]);
export type ParentToPreviewMessage = z.infer<typeof ParentToPreviewMessageSchema>;

export const PreviewToParentMessageSchema = z.discriminatedUnion('type', [
  envelope('preview:ready', z.object({})),
  envelope('preview:rendered', z.object({ contentVersion: z.number().int().nonnegative() })),
  envelope(
    'preview:section-clicked',
    z.object({ sectionId: z.string(), type: z.string(), label: z.string() }),
  ),
  // Fires on Esc in select mode: the iframe owns the keydown (it never bubbles to the parent window), so it
  // must tell the parent to clear its select-mode state too (F8.5.4).
  envelope('preview:select-mode-exited', z.object({})),
  envelope('preview:navigation-blocked', z.object({ href: z.string() })),
  envelope(
    'preview:error',
    z.object({
      sectionId: z.string().optional(),
      type: z.string().optional(),
      variant: z.string().optional(),
      message: z.string(),
    }),
  ),
]);
export type PreviewToParentMessage = z.infer<typeof PreviewToParentMessageSchema>;

type AnyPreviewMessage = ParentToPreviewMessage | PreviewToParentMessage;
export type PreviewMessageType = AnyPreviewMessage['type'];
export type PreviewMessageOf<TType extends PreviewMessageType> = Extract<
  AnyPreviewMessage,
  { type: TType }
>;

/** Builds a protocol message: `previewMessage('preview:ready', {})`. */
export function previewMessage<TType extends PreviewMessageType>(
  type: TType,
  payload: PreviewMessageOf<TType>['payload'],
): PreviewMessageOf<TType> {
  return {
    source: PREVIEW_MESSAGE_SOURCE,
    v: PREVIEW_PROTOCOL_VERSION,
    type,
    payload,
  } as PreviewMessageOf<TType>;
}
