import { findSectionRef, resolveCtaHref } from '../anchors';
import { useSiteRender } from '../context';

/** Resolves a CTA target against the sections on the page (`section:@contact-form` → `#s-<id>`). */
export function useHref(target: string): string {
  const { sections } = useSiteRender();
  return resolveCtaHref(target, (ref) => findSectionRef(sections, ref));
}
