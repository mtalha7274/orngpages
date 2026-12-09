import { sectionIdForFile } from '@repo/shared';
import { SiteEditError } from './site-edits';

/** Finds the opening tag carrying `data-section-id="<id>"`: returns [start, end) of the tag text. */
function openingTag(source: string, sectionId: string): [number, number] | null {
  const marker = source.indexOf(`data-section-id="${sectionId}"`);
  if (marker === -1) {
    return null;
  }
  const start = source.lastIndexOf('<', marker);
  let depth = 0;
  let quote: string | null = null;
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) {
      if (char === quote) {
        quote = null;
      }
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0) {
      return [start, index + 1];
    }
  }
  return null;
}

function styleEntries(tag: string): Map<string, string> {
  const match = /\sstyle=\{\{([\s\S]*?)\}\}/.exec(tag);
  const entries = new Map<string, string>();
  if (!match) {
    return entries;
  }
  for (const part of match[1]!.split(/,(?![^(]*\))/)) {
    const colon = part.indexOf(':');
    if (colon > 0) {
      entries.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
  }
  return entries;
}

/** Sections whose root shows a full-bleed photo under a dark overlay (the kit's image hero and CTA banner). Their
 * own `background` is hidden behind both, so what reads as "the background" is the overlay. */
export function hasPhotoBackground(source: string, sectionId: string): boolean {
  const range = openingTag(source, sectionId);
  return range !== null && /\bis-image(-background)?\b/.test(source.slice(...range));
}

/** Sets (or clears, with "") inline style properties on a section's root element. Keys that aren't plain
 * identifiers (CSS variables like `--overlay`) are quoted. */
export function styleSectionSource(
  source: string,
  sectionId: string,
  styles: Record<string, string | undefined>,
): string {
  const range = openingTag(source, sectionId);
  if (!range) {
    throw new SiteEditError(`Couldn't find the "${sectionId}" section's root element.`);
  }
  const [start, end] = range;
  let tag = source.slice(start, end);
  const entries = styleEntries(tag);
  for (const [property, value] of Object.entries(styles)) {
    if (value === undefined) {
      continue;
    }
    const key = /^[A-Za-z]\w*$/.test(property) ? property : `'${property}'`;
    if (value.trim() === '') {
      entries.delete(key);
    } else {
      entries.set(key, JSON.stringify(value.trim()).replaceAll('"', "'"));
    }
  }
  const style =
    entries.size > 0
      ? ` style={{ ${[...entries].map(([key, value]) => `${key}: ${value}`).join(', ')} }}`
      : '';
  tag = /\sstyle=\{\{[\s\S]*?\}\}/.test(tag)
    ? tag.replace(/\sstyle=\{\{[\s\S]*?\}\}/, style)
    : tag.replace(/\s*(\/?>)$/, `${style}$1`);
  return source.slice(0, start) + tag + source.slice(end);
}

export function sectionFile(files: ReadonlyMap<string, string>, sectionId: string): string {
  const path = [...files.keys()].find((file) => sectionIdForFile(file) === sectionId);
  if (path) {
    return path;
  }
  const holder = [...files].find(([, content]) =>
    content.includes(`data-section-id="${sectionId}"`),
  );
  if (holder) {
    return holder[0];
  }
  throw new SiteEditError(
    `There's no "${sectionId}" section.`,
    'Use a section id from the site state (e.g. hero, services, contact-form).',
  );
}
