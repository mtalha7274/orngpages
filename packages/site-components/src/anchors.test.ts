import { describe, expect, it } from 'vitest';
import { findSectionRef, resolveCtaHref, sectionAnchorId } from './anchors';

const sections = [
  { id: 'a1', type: 'hero' },
  { id: 'c1', type: 'contact-form' },
];

describe('sectionAnchorId', () => {
  it('prefixes the section id', () => {
    expect(sectionAnchorId('abc123')).toBe('s-abc123');
  });
});

describe('resolveCtaHref', () => {
  const resolve = (ref: string) => findSectionRef(sections, ref);

  it('turns section targets into in-page anchors', () => {
    expect(resolveCtaHref('section:c1', resolve)).toBe('#s-c1');
    expect(resolveCtaHref('section:@contact-form', resolve)).toBe('#s-c1');
  });

  it('falls back to # for sections that are not on the page', () => {
    expect(resolveCtaHref('section:missing', resolve)).toBe('#');
    expect(resolveCtaHref('section:@faq', resolve)).toBe('#');
  });

  it.each(['tel:+15555550100', 'mailto:hello@example.com', 'https://example.com'])(
    'passes %s through unchanged',
    (target) => {
      expect(resolveCtaHref(target)).toBe(target);
    },
  );
});
