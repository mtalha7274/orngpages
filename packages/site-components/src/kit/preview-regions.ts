// CLEAN-APPS-PLAN CL5: what a tap in the preview belongs to. Select and Edit text work on anything the preview shows:
// a tap belongs to its section when the site's code marks one (`data-section-id`), and anywhere else (app screens
// rarely mark sections) to a region, the block of the page around it. Regions are found, never written onto the page:
// React owns an app's elements.
import { BUILT_IN_REGION_ID, REGION_ID_PREFIX, regionIdForFile } from '@repo/shared';

const STAMP = 'data-orngpages-src';
/** Not the page's content: what never shows, and the preview agent's own overlay and text frame. */
const NOT_CONTENT =
  'script, style, link, template, noscript, #orngpages-select-overlay, #orngpages-selection-frame, #orngpages-text-frame';

export function humanize(type: string): string {
  const words = type.replaceAll('-', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function contentChildren(element: Element): Element[] {
  return [...element.children].filter((child) => !child.matches(NOT_CONTENT));
}

/** Where regions start: the page's `main` (else the app's container, else the body), past wrappers that hold
 * nothing else, so `<main><div class="app-shell">…` splits at the shell's children. */
function regionRoot(element: Element): Element {
  const doc = element.ownerDocument;
  let root: Element = element.closest('main') ?? doc.getElementById('orngpages-app') ?? doc.body;
  if (!root.contains(element)) {
    root = doc.body;
  }
  for (;;) {
    const children = contentChildren(root);
    const only = children.length === 1 ? children[0]! : null;
    if (!only || only === element || !only.contains(element)) {
      return root;
    }
    root = only;
  }
}

/** The block of the page a tap on `element` belongs to; null for the page's frame itself (`main`, the body). */
export function regionAt(element: Element): HTMLElement | null {
  const root = regionRoot(element);
  if (element === root || !root.contains(element)) {
    return null;
  }
  let region = element;
  while (region.parentElement && region.parentElement !== root) {
    region = region.parentElement;
  }
  return region instanceof HTMLElement ? region : null;
}

/** What a tap on `target` is scoped to: its section, else its region. */
export function sectionAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) {
    return null;
  }
  return target.closest<HTMLElement>('[data-section-id]') ?? regionAt(target);
}

export function isRegion(section: Element): boolean {
  return !section.hasAttribute('data-section-id');
}

/** A section's id and name; a region's come from the file that wrote it (`src/pages/Matches.tsx`: "Matches page"). */
export function scopeOf(section: HTMLElement): { id: string; label: string } {
  if (!isRegion(section)) {
    return {
      id: section.dataset.sectionId ?? '',
      label: humanize(section.dataset.sectionType ?? section.dataset.sectionId ?? ''),
    };
  }
  const stamp =
    section.getAttribute(STAMP) ?? section.querySelector(`[${STAMP}]`)?.getAttribute(STAMP);
  const file = stamp?.split(':')[0] ?? '';
  const id = regionIdForFile(file);
  if (!id) {
    // Only the platform's own parts (a loading placeholder) have no file.
    return { id: BUILT_IN_REGION_ID, label: 'Page' };
  }
  const name = humanize(id.slice(REGION_ID_PREFIX.length));
  return { id, label: file.startsWith('src/pages/') ? `${name} page` : name };
}
