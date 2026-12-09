import { describe, expect, it } from 'vitest';
import { kitStylesFor } from './kit-styles';

describe('kitStylesFor', () => {
  it('shows the overlay painted over an image hero', () => {
    const styles = kitStylesFor(
      '<section className="section s-hero hero is-image-background"><div className="hero-overlay" /></section>',
    );
    expect(styles).toContain('.hero-overlay{');
    expect(styles).toContain('--overlay');
  });

  it('skips generic layout classes', () => {
    expect(kitStylesFor('<div className="container stack" />')).toBeNull();
  });
});
