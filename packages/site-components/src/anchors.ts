const SECTION_ANCHOR_PREFIX = 's-';
const SECTION_TARGET_PREFIX = 'section:';

/** DOM id for a section: used by SectionShell, CTA anchors and preview highlighting. */
export function sectionAnchorId(sectionId: string): string {
  return `${SECTION_ANCHOR_PREFIX}${sectionId}`;
}

/** Maps a section reference (`<id>` or `@<type>`) to a section id on the page. */
export type SectionRefResolver = (ref: string) => string | undefined;

export function findSectionRef(
  sections: ReadonlyArray<{ id: string; type: string }>,
  ref: string,
): string | undefined {
  if (ref.startsWith('@')) {
    return sections.find((section) => section.type === ref.slice(1))?.id;
  }
  return sections.some((section) => section.id === ref) ? ref : undefined;
}

/** Resolves a CTA target (`section:…`, `tel:`, `mailto:`, `https:`) to an href. Unknown sections become `#`. */
export function resolveCtaHref(target: string, resolveSection?: SectionRefResolver): string {
  if (!target.startsWith(SECTION_TARGET_PREFIX)) {
    return target;
  }
  const ref = target.slice(SECTION_TARGET_PREFIX.length);
  const sectionId = resolveSection ? resolveSection(ref) : ref.startsWith('@') ? undefined : ref;
  return sectionId ? `#${sectionAnchorId(sectionId)}` : '#';
}
