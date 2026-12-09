import { describe, expect, it } from 'vitest';
import { UI_COMPONENT_FILES } from '../../code/ui-components';
import { AgentContextBuilder, excerptAround, textIndex } from './context-builder';

type Block = (
  files: ReadonlyMap<string, string>,
  scoped: null,
  priority: readonly string[],
  maxTokens: number,
) => string;
const siteFilesBlock = (AgentContextBuilder.prototype as unknown as { siteFilesBlock: Block })
  .siteFilesBlock;

const page = (name: string, size: number) =>
  `export default function ${name}() {\n  return <p>${'word '.repeat(size)}</p>;\n}\n`;

describe('the build lane on a big site (BQ2.1)', () => {
  it('shows the core files and the most relevant ones in full, and the rest by name', () => {
    const files = new Map([
      ['site.json', '{"name":"x","pages":[{"path":"/","file":"src/pages/Home.tsx"}]}'],
      ['src/Layout.tsx', page('Layout', 20)],
      ['src/styles.css', '@import "tailwindcss";'],
      ['src/pages/Home.tsx', page('Home', 800)],
      ['src/pages/Matches.tsx', page('Matches', 800)],
      ['src/pages/Profile.tsx', page('Profile', 800)],
      ...Object.entries(UI_COMPONENT_FILES),
    ]);
    const block = siteFilesBlock(files, null, ['src/pages/Profile.tsx'], 1_400);
    expect(block).toContain('The site is too big to show whole');
    expect(block).toContain('--- site.json');
    expect(block).toContain('--- src/Layout.tsx');
    expect(block).toContain('--- src/pages/Profile.tsx');
    expect(block).not.toContain('--- src/pages/Matches.tsx');
    expect(block).toMatch(
      /Other files \(not shown.*src\/pages\/Home\.tsx, src\/pages\/Matches\.tsx/,
    );
    // The starter's components are one line each, not code.
    expect(block).not.toContain('--- src/components/ui/button.tsx');
    expect(block).toContain('`button`: Button (variant');
  });

  it('shows every file while they fit', () => {
    const files = new Map([
      ['site.json', '{}'],
      ['src/pages/Home.tsx', page('Home', 10)],
    ]);
    expect(siteFilesBlock(files, null, [], 15_000)).toContain(
      'Every file of the site as it is now',
    );
  });
});

describe('the chat lane text list (BQ2.3)', () => {
  it('covers app screens in pages and components, not the shipped UI components', () => {
    const index = textIndex(
      new Map([
        ['src/components/ui/button.tsx', '<button>Click me</button>'],
        ['src/components/MatchCard.tsx', '<p>Say hello to your match</p>'],
        ['src/pages/Discover.tsx', '<h1>Discover people nearby</h1>'],
        ['src/sections/Hero.tsx', '<h1>Find your person</h1>'],
      ]),
    );
    expect(index.split('\n').map((line) => line.split(':')[0])).toEqual([
      '- src/sections/Hero.tsx',
      '- src/pages/Discover.tsx',
      '- src/components/MatchCard.tsx',
    ]);
  });
});

describe('a long pointed file (BQ2.4)', () => {
  it('shows the lines around the element, not just the top', () => {
    const content = Array.from(
      { length: 300 },
      (_, index) => `line ${index + 1} ${'x'.repeat(30)}`,
    ).join('\n');
    const excerpt = excerptAround(content, 200, 2_000);
    expect(excerpt).toContain('line 200 ');
    expect(excerpt).not.toContain('line 1 ');
    expect(excerpt.length).toBeLessThan(2_200);
    expect(excerpt).toMatch(/^… \(lines \d+-\d+ of 300; read_file for the rest\)/);
  });
});
