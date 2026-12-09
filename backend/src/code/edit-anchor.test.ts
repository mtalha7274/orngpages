import { describe, expect, it } from 'vitest';
import { elementAnchor, likelyRegion } from './edit-anchor';

const CONTACT = `export default function Contact() {
  return (
    <section data-section-id="contact">
      <div className="mx-auto max-w-6xl">
        <h2 className="text-4xl font-bold">Get in touch</h2>
        <p className="max-w-md text-lg text-muted-foreground">
          Questions about an order? Send us a message.
        </p>
      </div>
    </section>
  );
}
`;

// The gaming-PC store build (production, 2026-11-09): the same edit sent five times with only newText.
const NEW_TEXT = `          <p className="max-w-md text-lg text-muted-foreground">
            Not sure a part fits your build? Send us your specs and budget.
          </p>`;

describe('elementAnchor (EN5)', () => {
  it('finds the one element newText rewrites, by its opening line and closing tag', () => {
    const files = new Map([
      ['src/pages/Contact.tsx', CONTACT],
      ['src/sections/Hero.tsx', '<p className="text-lg">Hi</p>\n'],
    ]);
    expect(elementAnchor(files, NEW_TEXT)).toEqual({
      path: 'src/pages/Contact.tsx',
      oldText: [
        '        <p className="max-w-md text-lg text-muted-foreground">',
        '          Questions about an order? Send us a message.',
        '        </p>',
      ].join('\n'),
      startLine: 6,
      endLine: 8,
    });
  });

  it('gives up when the opening line is in two places', () => {
    const files = new Map([
      ['src/pages/Contact.tsx', CONTACT],
      ['src/pages/About.tsx', CONTACT.replace('Contact', 'About')],
    ]);
    expect(elementAnchor(files, NEW_TEXT)).toBeNull();
    expect(elementAnchor(files, NEW_TEXT, 'src/pages/About.tsx')?.path).toBe('src/pages/About.tsx');
  });

  it('only takes a whole element: not one line, a self-closing tag or a different closing tag', () => {
    const files = new Map([['src/pages/Contact.tsx', CONTACT]]);
    expect(
      elementAnchor(files, '<p className="max-w-md text-lg text-muted-foreground">Hi</p>'),
    ).toBeNull();
    expect(elementAnchor(files, '<img src="a.jpg" />\n<p>x</p>')).toBeNull();
    expect(
      elementAnchor(files, '<p className="max-w-md text-lg text-muted-foreground">\nHi\n</div>'),
    ).toBeNull();
    expect(elementAnchor(files, 'Just some words')).toBeNull();
  });
});

describe('likelyRegion (EN5)', () => {
  it('shows the lines a newText most likely rewrites', () => {
    const files = new Map([
      ['src/pages/Contact.tsx', CONTACT],
      ['src/styles.css', '.hero { color: red; }\n'],
    ]);
    const region = likelyRegion(files, '<h2 className="text-4xl font-bold">Talk to us</h2>');
    expect(region?.path).toBe('src/pages/Contact.tsx');
    expect(region?.text).toContain('Get in touch');
  });

  it('returns null when nothing is close', () => {
    expect(likelyRegion(new Map([['src/a.ts', 'export const a = 1;\n']]), 'zzz qqq')).toBeNull();
  });
});
