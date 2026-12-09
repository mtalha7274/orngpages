import { describe, expect, it } from 'vitest';
import { applyEdit, EditError } from './code-store.service';

const HERO = `export default function Hero() {
  return (
    <section data-section-id="hero">
      <h1>Sparkling pools</h1>
      <p>Weekly cleaning</p>
    </section>
  );
}
`;

function tree(): Map<string, string> {
  return new Map([['src/sections/Hero.tsx', HERO]]);
}

describe('applyEdit (edit_file and friends, B9.3.9)', () => {
  it('replaces exact text', () => {
    const files = tree();
    applyEdit(files, {
      kind: 'replace',
      path: 'src/sections/Hero.tsx',
      old: 'Sparkling pools',
      new: 'Crystal pools',
    });
    expect(files.get('src/sections/Hero.tsx')).toContain('<h1>Crystal pools</h1>');
  });

  it('matches text whose indentation drifted, and pasted line numbers', () => {
    const files = tree();
    applyEdit(files, {
      kind: 'replace',
      path: 'src/sections/Hero.tsx',
      old: '  4|  <h1>Sparkling pools</h1>\n  5|<p>Weekly cleaning</p>',
      new: '<h1>New</h1>',
    });
    expect(files.get('src/sections/Hero.tsx')).toContain('<h1>New</h1>');
    expect(files.get('src/sections/Hero.tsx')).not.toContain('Weekly cleaning');
  });

  it('refuses ambiguous text unless replaceAll', () => {
    const files = new Map([['a.tsx', 'x x']]);
    expect(() => applyEdit(files, { kind: 'replace', path: 'a.tsx', old: 'x', new: 'y' })).toThrow(
      /appears 2 times/,
    );
    applyEdit(files, { kind: 'replace', path: 'a.tsx', old: 'x', new: 'y', replaceAll: true });
    expect(files.get('a.tsx')).toBe('y y');
  });

  it('shows the file when the text is not found, so the model can retry without asking', () => {
    const files = tree();
    const attempt = () =>
      applyEdit(files, { kind: 'replace', path: 'src/sections/Hero.tsx', old: 'Nope', new: 'x' });
    expect(attempt).toThrow(EditError);
    expect(attempt).toThrow(
      expect.objectContaining({ hint: expect.stringContaining('Sparkling pools') }),
    );
  });

  it('matches a copy whose quote style or spacing drifted (AGENT-QUALITY-PLAN AQ1.3)', () => {
    const files = tree();
    // Seen 2026-10-10: the model sent single quotes for the file's double quotes.
    applyEdit(files, {
      kind: 'replace',
      path: 'src/sections/Hero.tsx',
      old: "<section  data-section-id='hero'>",
      new: '<section data-section-id="hero" style={{ background: "#0b1f3a" }}>',
    });
    expect(files.get('src/sections/Hero.tsx')).toContain('background: "#0b1f3a"');
    // A line break moved and spaces dropped.
    applyEdit(files, {
      kind: 'replace',
      path: 'src/sections/Hero.tsx',
      old: '<h1>Sparkling pools</h1><p>Weekly cleaning</p>',
      new: '<h1>Fresh</h1>',
    });
    expect(files.get('src/sections/Hero.tsx')).toContain('<h1>Fresh</h1>');
    expect(files.get('src/sections/Hero.tsx')).not.toContain('Weekly cleaning');
  });

  it('matches a copy with curly quotes for straight ones (PRODUCT-REVIEW §2.4)', () => {
    const files = tree();
    applyEdit(files, {
      kind: 'replace',
      path: 'src/sections/Hero.tsx',
      old: '<section data-section-id=\u201Chero\u201D>',
      new: '<section data-section-id="hero" className="dark">',
    });
    expect(files.get('src/sections/Hero.tsx')).toContain('className="dark"');
  });

  it('says why an edit that changes nothing is refused', () => {
    expect(() =>
      applyEdit(tree(), {
        kind: 'replace',
        path: 'src/sections/Hero.tsx',
        old: '<h1>Sparkling pools</h1>',
        new: '<h1>Sparkling pools</h1>',
      }),
    ).toThrow(/nothing would change/);
  });

  it('undoes JSON escapes copied along with the code', () => {
    const files = tree();
    applyEdit(files, {
      kind: 'replace',
      path: 'src/sections/Hero.tsx',
      old: '<section data-section-id=\\"hero\\">\\n      <h1>Sparkling pools</h1>',
      new: '<section data-section-id=\\"hero\\">\\n      <h1>Clear pools</h1>',
    });
    expect(files.get('src/sections/Hero.tsx')).toContain('<h1>Clear pools</h1>');
    expect(files.get('src/sections/Hero.tsx')).not.toContain('\\"');
  });

  it('still refuses a loose match that fits more than one place', () => {
    const files = new Map([
      ['a.tsx', '<p className="note">Call us today</p>\n<p className="note">Call us  today</p>'],
    ]);
    expect(() =>
      applyEdit(files, {
        kind: 'replace',
        path: 'a.tsx',
        old: "<p className='note'>Call us today</p>",
        new: '<p>x</p>',
      }),
    ).toThrow(/appears 2 times/);
  });

  it('renames, deletes, and reports missing files', () => {
    const files = tree();
    applyEdit(files, { kind: 'rename', from: 'src/sections/Hero.tsx', to: 'src/sections/Top.tsx' });
    expect([...files.keys()]).toEqual(['src/sections/Top.tsx']);
    applyEdit(files, { kind: 'delete', path: 'src/sections/Top.tsx' });
    expect(files.size).toBe(0);
    expect(() => applyEdit(files, { kind: 'delete', path: 'src/sections/Top.tsx' })).toThrow(
      /doesn't exist/,
    );
  });
});
