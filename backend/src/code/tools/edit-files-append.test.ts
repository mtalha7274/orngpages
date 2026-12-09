import { describe, expect, it } from 'vitest';
import type { CodeStoreService } from '../code-store.service';
import { EditFilesTool } from './code.tools';

type Edits = (
  ctx: unknown,
  input: unknown,
  files: Map<string, string>,
) => Promise<{ edits: { kind: string; path: string; content?: string }[] }>;

describe('edit_files append (BQ1.6)', () => {
  const tool = new EditFilesTool({} as CodeStoreService);
  const edits = (tool as unknown as { edits: Edits }).edits.bind(tool);

  it('adds to the end of a file, one append after another, and creates a missing file', async () => {
    const files = new Map([['src/styles.css', '@import "tailwindcss";\n\n']]);
    const result = await edits(
      {},
      {
        summary: 'Added styles',
        edits: [
          { path: 'src/styles.css', newText: '.a { color: red; }', append: true },
          { path: 'src/styles.css', newText: '.b { color: blue; }\n', append: true },
          { path: 'src/data/notes.ts', newText: 'export const x = 1;', append: true },
        ],
      },
      files,
    );
    expect(result.edits.map((edit) => edit.content)).toEqual([
      '@import "tailwindcss";\n\n.a { color: red; }\n',
      '@import "tailwindcss";\n\n.a { color: red; }\n\n.b { color: blue; }\n',
      'export const x = 1;\n',
    ]);
  });

  it('refuses an edit with neither oldText nor append, naming both', async () => {
    await expect(
      edits({}, { summary: 'x', edits: [{ path: 'src/a.ts', newText: 'y' }] }, new Map()),
    ).rejects.toThrow(/no oldText/);
  });

  // BQ9: the 2026-10-18 benchmark's edit that fixed a line it had just quoted, without saying where.
  it('finds the file for an edit without a path from its oldText, and asks when it is unclear', async () => {
    const files = new Map([
      ['src/sections/QuoteForm.tsx', "import Textarea from '../components/ui/textarea';\n"],
      ['src/sections/Hero.tsx', 'export default function Hero() {}\n'],
    ]);
    const result = await edits(
      {},
      {
        summary: 'Fixed the import',
        edits: [
          {
            oldText: "import Textarea from '../components/ui/textarea';",
            newText: "import { Textarea } from '../components/ui/textarea';",
          },
        ],
      },
      files,
    );
    expect(result.edits[0]!.path).toBe('src/sections/QuoteForm.tsx');
    await expect(
      edits({}, { summary: 'x', edits: [{ oldText: 'port', newText: 'y' }] }, files),
    ).rejects.toThrow(
      'An edit has no path, and its oldText is in src/sections/QuoteForm.tsx, src/sections/Hero.tsx.',
    );
  });

  // EN5: the gaming-PC store build (production, 2026-11-09) sent this edit five times with only newText.
  it('replaces the one element an edit without oldText rewrites, and says so', async () => {
    const files = new Map([
      [
        'src/pages/Contact.tsx',
        '<section>\n  <p className="lead">\n    Old words.\n  </p>\n</section>\n',
      ],
    ]);
    const result = (await edits(
      {},
      { summary: 'x', edits: [{ newText: '<p className="lead">\n  New words.\n</p>' }] },
      files,
    )) as unknown as {
      edits: { kind: string; path: string; old: string }[];
      extra: { note: string };
    };
    expect(result.edits[0]).toMatchObject({
      kind: 'replace',
      path: 'src/pages/Contact.tsx',
      old: '  <p className="lead">\n    Old words.\n  </p>',
    });
    expect(result.extra.note).toContain('lines 2-4 of src/pages/Contact.tsx');
  });

  it('refuses an edit without oldText it cannot place, showing the lines it most likely meant', async () => {
    const files = new Map([
      ['src/pages/Contact.tsx', '<section>\n  <h2>Get in touch today</h2>\n</section>\n'],
    ]);
    await expect(
      edits({}, { summary: 'x', edits: [{ newText: '<h2>Get in touch now</h2>' }] }, files),
    ).rejects.toMatchObject({
      message: 'An edit has no oldText and no path, so there is nothing to replace.',
      hint: expect.stringContaining(
        'src/pages/Contact.tsx from line 1:\n<section>\n  <h2>Get in touch today</h2>',
      ),
    });
  });
});
