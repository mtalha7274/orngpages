import { type SitePlaceholder, sectionIdForFile } from '@repo/shared';

/** Starter copy distinctive enough to flag as "this is still a placeholder" (B9.4.2): text the old section-era
 * templates filled in when a fact was missing. Common words ("our business", "us") would flag genuine copy. */
export const GENERIC_FALLBACK_MARKERS = ['your area', 'what we do best'] as const;

/** F8.6.2: sections still showing sample content — sample reviews and facts a template marked with
 * `data-placeholder`, and generic filler written where a real detail was never given. */
export function sitePlaceholders(files: ReadonlyMap<string, string>): SitePlaceholder[] {
  const found: SitePlaceholder[] = [];
  for (const [path, source] of files) {
    const sectionId = sectionIdForFile(path);
    if (!sectionId) {
      continue;
    }
    const marked = (source.match(/data-placeholder(?:=\{?["']?true["']?\}?)?/g) ?? []).length;
    if (marked > 0) {
      found.push({
        sectionId,
        kind: /testimonial|review|quote/i.test(path + source.slice(0, 400)) ? 'reviews' : 'facts',
        count: marked,
      });
    }
    const filler = GENERIC_FALLBACK_MARKERS.filter((marker) => source.includes(marker)).length;
    if (filler > 0) {
      found.push({ sectionId, kind: 'text', count: filler });
    }
  }
  return found;
}
