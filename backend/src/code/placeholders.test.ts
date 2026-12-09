import { describe, expect, it } from 'vitest';
import { sitePlaceholders } from './placeholders';

describe('sitePlaceholders (F8.6.2)', () => {
  it('finds sample reviews and generic filler per section', () => {
    const files = new Map([
      [
        'src/sections/Testimonials.tsx',
        '<section data-section-id="testimonials"><blockquote data-placeholder="true">Great!</blockquote><blockquote data-placeholder="true">Nice</blockquote></section>',
      ],
      [
        'src/sections/Hero.tsx',
        '<section data-section-id="hero"><p>Proudly serving your area</p></section>',
      ],
      ['src/pages/Home.tsx', 'data-placeholder="true"'],
    ]);
    expect(sitePlaceholders(files)).toEqual([
      { sectionId: 'testimonials', kind: 'reviews', count: 2 },
      { sectionId: 'hero', kind: 'text', count: 1 },
    ]);
  });
});
