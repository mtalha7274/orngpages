import { describe, expect, it } from 'vitest';
import { hasPhotoBackground, styleSectionSource } from './style-section';

const SECTION = `export default function Services() {
  return (
    <section
      id="s-services"
      data-section-id="services"
      className="section"
    >
      <ul style={{ '--grid-min': '16rem' }} />
    </section>
  );
}`;

describe('styleSectionSource', () => {
  it('adds a style to the section root only', () => {
    const out = styleSectionSource(SECTION, 'services', { background: '#dbeafe' });
    expect(out).toContain(`className="section" style={{ background: '#dbeafe' }}>`);
    expect(out).toContain(`<ul style={{ '--grid-min': '16rem' }} />`);
  });

  it('merges into an existing style and removes with ""', () => {
    const once = styleSectionSource(SECTION, 'services', { background: '#dbeafe', color: '#111' });
    const twice = styleSectionSource(once, 'services', { background: '' });
    expect(twice).toContain(`style={{ color: '#111' }}`);
    expect(twice).not.toContain('#dbeafe');
  });

  it('recognises a photo section and quotes CSS variable keys', () => {
    const hero = `<section data-section-id="hero" className="section hero is-image-background" style={{ background: '#fff' }}>x</section>`;
    expect(hasPhotoBackground(hero, 'hero')).toBe(true);
    expect(hasPhotoBackground(SECTION, 'services')).toBe(false);
    const tinted = styleSectionSource(hero, 'hero', {
      '--overlay': 'rgb(255 200 200 / 0.4)',
      background: '',
    });
    expect(tinted).toContain(`style={{ '--overlay': 'rgb(255 200 200 / 0.4)' }}`);
  });
});
