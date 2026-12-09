export type PreviewFrameMode = 'thumbnail' | 'interactive' | 'full';
export type PreviewDevice = 'desktop' | 'tablet' | 'mobile';
/** The preview's floating toolbar: pick an element, or edit words in place. */
export type PreviewTool = 'select' | 'text' | null;

/** Phone and tablet screens at the most common devices' CSS sizes: iPhone 15 and 16 (393 by 852) and iPad (10th
 * generation) and iPad Air 11" (820 by 1180). The preview keeps their shape and scales them down to fit. */
export const PREVIEW_DEVICE_SIZES: Readonly<
  Record<Exclude<PreviewDevice, 'desktop'>, { width: number; height: number }>
> = {
  tablet: { width: 820, height: 1180 },
  mobile: { width: 393, height: 852 },
};

export const PREVIEW_DEVICE_WIDTHS: Readonly<Record<PreviewDevice, number>> = {
  desktop: 1280,
  tablet: PREVIEW_DEVICE_SIZES.tablet.width,
  mobile: PREVIEW_DEVICE_SIZES.mobile.width,
};

/** A box on screen, in CSS pixels. */
export interface PreviewRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PreviewHighlightRequest {
  sectionIds: string[];
  scroll: boolean;
  /** Bumped for every request so the same section(s) can be re-highlighted (e.g. two edits in a row). */
  nonce: number;
}

/** A one-off instruction for the preview iframe from outside it. `nonce` makes the same command sendable twice. */
export interface PreviewCommand {
  type:
    | 'preview:navigate'
    | 'preview:history'
    | 'preview:select-parent'
    | 'preview:clear-selection'
    /** E3.5: after a save re-renders the page, select this (the removed element's parent). */
    | 'preview:select-after-render'
    /** How a Text-tool save went (`preview:text-commit`). */
    | 'preview:text-result';
  payload: Record<string, unknown>;
  nonce: number;
}
