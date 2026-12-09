import { z } from 'zod';

/**
 * Manual content editing: the owner taps an element in the preview and changes its text, link or image, or its
 * section's colours and spacing, without the AI. The preview reports what was tapped (`EditableElement`); the
 * panel sends `ContentEditRequest`, which the server applies to the section's code and saves through the
 * build gate like any other edit.
 */

/** Which one of several identical matches in the section (0-based, in page order). */
const occurrence = z.number().int().nonnegative().max(500);

/** Where an element was written, as the preview stamps it (`src/sections/Hero.tsx:42:7`, EDIT-MODE-PLAN E1). */
export const SOURCE_REF_RE = /^src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.tsx?:\d{1,6}:\d{1,6}$/;
const sourceRef = z.string().max(300).regex(SOURCE_REF_RE);

/**
 * CLEAN-APPS-PLAN CL5: Select and Edit text work on anything the preview shows. A part of a page the code gives no
 * section of its own (most app screens) is a region, named after the file that wrote it: `region:matches` for
 * `src/pages/Matches.tsx`. Never a real section id, so nothing searches for a section by it.
 */
export const REGION_ID_PREFIX = 'region:';
/** A region no project file wrote: the platform's own placeholders. */
export const BUILT_IN_REGION_ID = `${REGION_ID_PREFIX}built-in`;

export function isRegionId(id: string): boolean {
  return id.startsWith(REGION_ID_PREFIX);
}

/** `src/components/AppHeader.tsx` → `region:app-header`. */
export function regionIdForFile(path: string): string | null {
  const base = /([A-Za-z0-9_-]+)\.tsx?$/.exec(path)?.[1];
  if (!base) {
    return null;
  }
  const words = base
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replaceAll(/([A-Za-z])(\d)/g, '$1-$2')
    .toLowerCase();
  return `${REGION_ID_PREFIX}${words}`.slice(0, 60);
}

/** The file a region id names; a page wins over a component of the same name. */
export function fileForRegionId(paths: Iterable<string>, id: string): string | undefined {
  const matches = [...paths].filter(
    (path) => path.startsWith('src/') && regionIdForFile(path) === id,
  );
  return matches.find((path) => path.startsWith('src/pages/')) ?? matches[0];
}

export const EDITABLE_KINDS = [
  'text',
  'link',
  'image',
  'image-slot',
  'mixed',
  'element',
  'section',
] as const;
export type EditableKind = (typeof EDITABLE_KINDS)[number];

/** One entry in the Content panel's layer lists (E2.2): enough to show it and ask the preview to select it. */
export const LayerSummarySchema = z.object({
  handle: z.string().max(20),
  kind: z.enum(EDITABLE_KINDS),
  label: z.string().max(120),
  tag: z.string().max(20),
  source: sourceRef.optional(),
  iteration: z.number().int().nonnegative().max(500).optional(),
});
export type LayerSummary = z.infer<typeof LayerSummarySchema>;

export const EditableElementSchema = z.object({
  sectionId: z.string().min(1).max(60),
  sectionLabel: z.string().max(80),
  /** `text`: a heading, paragraph, list item… · `link`: a link or button · `image`: a photo ·
   * `image-slot`: an empty image placeholder · `mixed`: text with formatting inside (edit it through the AI) ·
   * `element`: a box, overlay, list or form (remove it, or style its section) ·
   * `section`: the section itself (its colours and spacing). */
  kind: z.enum(EDITABLE_KINDS),
  tag: z.string().max(20),
  /** The element's text; empty when it can't be edited as plain text (a link wrapping an icon, a photo). */
  text: z.string().max(2_000),
  textOccurrence: occurrence,
  href: z.string().max(2_000).optional(),
  hrefOccurrence: occurrence.optional(),
  src: z.string().max(2_000).optional(),
  alt: z.string().max(300).optional(),
  imageOccurrence: occurrence.optional(),
  /** The section's own colours, for the style controls. */
  sectionBackground: z.string().max(60).optional(),
  sectionColor: z.string().max(60).optional(),
  /** How the panel names it ("Image", "Heading: “Welcome”", "Overlay"). */
  label: z.string().max(120).optional(),
  /** The preview's handle for this element, to select its layers (E2.2). */
  handle: z.string().max(20).optional(),
  /** Where it was written (E1); absent for things the site's code doesn't write directly. */
  source: sourceRef.optional(),
  /** Which of the elements that JSX rendered (a list item), 0-based in page order. */
  iteration: z.number().int().nonnegative().max(500).optional(),
  /** It is or holds a `<LeadForm>`: removing it asks first. */
  containsLeadForm: z.boolean().optional(),
  /** Everything editable under the tap, top to bottom (E2.3 "Layers here"). */
  layers: z.array(LayerSummarySchema).max(40).optional(),
  /** From the element's parent up to its section (the breadcrumb). */
  parents: z.array(LayerSummarySchema).max(20).optional(),
  /** Editable things inside it (E2.3 "Inside this"). */
  children: z.array(LayerSummarySchema).max(40).optional(),
});
export type EditableElement = z.infer<typeof EditableElementSchema>;

export const SECTION_SPACING = ['compact', 'normal', 'roomy'] as const;
export type SectionSpacing = (typeof SECTION_SPACING)[number];

export const ContentEditOpSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    before: z.string().min(1).max(2_000),
    after: z.string().min(1).max(2_000),
    occurrence,
    /** The tapped element's stamp: the change is looked for inside it first (E3.2). */
    source: sourceRef.optional(),
    /** The stamps of the elements around it, nearest first: which use of a shared component was tapped. */
    sourceChain: z.array(sourceRef).max(12).optional(),
    /** The page the preview showed (`/chat/abc`), so words a page passes in are looked for in that page first. */
    pagePath: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal('link'),
    before: z.string().max(2_000),
    after: z.string().min(1).max(2_000),
    occurrence,
    source: sourceRef.optional(),
  }),
  z.object({
    kind: z.literal('image'),
    /** The current image's `src`, or `null` to fill an empty image placeholder. */
    before: z.string().max(2_000).nullable(),
    occurrence,
    src: z.url(),
    alt: z.string().max(300),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    source: sourceRef.optional(),
  }),
  z.object({
    /** E3.1: removes the tapped element (a list item is removed from its list). */
    kind: z.literal('remove'),
    source: sourceRef,
    tag: z.string().min(1).max(40),
    iteration: z.number().int().nonnegative().max(500).nullable(),
    text: z.string().max(2_000).optional(),
  }),
  z.object({
    /** E3.1: removes the whole section from the page it's on (from every page when it's in the Layout). */
    kind: z.literal('remove-section'),
    pagePath: z.string().max(200),
  }),
  z.object({
    kind: z.literal('section-style'),
    /** A colour value; "" removes it. On a section with a background photo it tints the photo. */
    background: z.string().max(60).optional(),
    textColor: z.string().max(60).optional(),
    spacing: z.enum(SECTION_SPACING).optional(),
  }),
]);
export type ContentEditOp = z.infer<typeof ContentEditOpSchema>;

export const ContentEditRequestSchema = z.object({
  sectionId: z.string().min(1).max(60),
  ops: z.array(ContentEditOpSchema).min(1).max(6),
  summary: z.string().min(1).max(200),
});
export type ContentEditRequest = z.infer<typeof ContentEditRequestSchema>;

export type ContentEditResponse =
  { ok: true; versionId: string; contentVersion: number } | { ok: false; message: string };
