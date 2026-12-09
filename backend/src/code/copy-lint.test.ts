import { describe, expect, it } from 'vitest';
import { copyProblems, fixEmDashes } from './copy-lint';

describe('copy lint (BQ5.1, BQ5.5)', () => {
  it('names made-up and placeholder copy, not form hints or comments', () => {
    const files = new Map([
      [
        'src/sections/Reviews.tsx',
        '<figure><blockquote>Best pool service ever!</blockquote><figcaption>Jane Doe</figcaption></figure>',
      ],
      ['src/Layout.tsx', '<a href="tel:5555550100">(555) 123-4567</a><p>Untitled project</p>'],
      [
        'src/pages/Contact.tsx',
        '// lorem ipsum in a comment\n<input placeholder="you@example.com" /><p>Proudly serving your area</p>',
      ],
      ['src/components/ui/input.tsx', '<p>Add your text</p>'],
    ]);
    expect(copyProblems(files)).toEqual([
      expect.stringMatching(/^src\/sections\/Reviews\.tsx: a made-up reviewer.*"Jane Doe"/),
      expect.stringMatching(/^src\/Layout\.tsx: "Untitled" as a name/),
      expect.stringMatching(/^src\/Layout\.tsx: a made-up phone number/),
      expect.stringMatching(/^src\/pages\/Contact\.tsx: generic filler/),
    ]);
    expect(copyProblems(files, ['src/pages/Contact.tsx'])).toHaveLength(1);
  });

  it('names empty image spots and placeholder images (BQ5.2)', () => {
    const files = new Map([
      ['src/sections/Hero.tsx', '<div className="image-missing rounded-media"></div>'],
      ['src/sections/Team.tsx', '<img src="https://via.placeholder.com/300" alt="" />'],
      ['src/sections/Gallery.tsx', '<img src="/assets/pool.jpg" alt="Pool" />'],
    ]);
    expect(copyProblems(files)).toEqual([
      expect.stringMatching(/^src\/sections\/Hero\.tsx: an empty image spot/),
      expect.stringMatching(/^src\/sections\/Team\.tsx: a placeholder image/),
    ]);
  });

  it('turns em dashes into commas, and into en dashes between numbers', () => {
    expect(
      fixEmDashes('<p>Licensed — insured — local. Open 9—5.</p>', 'src/sections/Hero.tsx'),
    ).toBe('<p>Licensed, insured, local. Open 9–5.</p>');
    expect(fixEmDashes("const tag = 'Pools—done right';", 'src/pages/Home.tsx')).toBe(
      "const tag = 'Pools, done right';",
    );
    expect(fixEmDashes('<p>a — b</p>', 'src/components/ui/card.tsx')).toBe('<p>a — b</p>');
  });
});
