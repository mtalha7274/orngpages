import { describe, expect, it } from 'vitest';
import { checkSyntax, repairedSyntax } from './syntax-check';

const page = (body: string) =>
  `export default function Page() {\n  return (\n    <section>\n${body}\n    </section>\n  );\n}\n`;

describe('repairedSyntax (EN5)', () => {
  it('self-closes a void element left open, even with a => inside its attributes', async () => {
    const fixed = await repairedSyntax(
      page('      <input onChange={(e) => setName(e.target.value)}>\n      <br>\n      <p>Hi</p>'),
      'src/pages/Page.tsx',
    );
    expect(fixed).toContain('<input onChange={(e) => setName(e.target.value)} />');
    expect(fixed).toContain('<br />');
  });

  it('turns an HTML comment into a JSX comment', async () => {
    const fixed = await repairedSyntax(page('      <!-- hero -->\n      <p>Hi</p>'), 'src/a.tsx');
    expect(fixed).toContain('{/* hero */}');
    expect(fixed).not.toContain('<!--');
  });

  it('escapes a bare > or } in JSX text', async () => {
    const fixed = await repairedSyntax(page('      <p>Order -> ship } done</p>'), 'src/a.tsx');
    expect(fixed).toContain("Order -{'>'} ship {'}'} done");
  });

  it('leaves a file it cannot make parse exactly as written', async () => {
    expect(await repairedSyntax(page('      <p>Hi</div>'), 'src/a.tsx')).toBeNull();
    expect(await repairedSyntax(page('      <br>\n      <p>{a +}</p>'), 'src/a.tsx')).toBeNull();
  });

  it('returns null for a file that already parses', async () => {
    expect(await repairedSyntax(page('      <p>Hi</p>'), 'src/a.tsx')).toBeNull();
  });
});

describe('checkSyntax (EN5)', () => {
  it('repairs what it can and reports every other changed file together', async () => {
    const files = new Map([
      ['src/a.tsx', page('      <br>')],
      ['src/b.tsx', page('      <p>Hi</div>')],
      ['src/c.ts', 'export const c = ;\n'],
      ['src/styles.css', 'not checked {'],
      ['src/untouched.tsx', 'broken (\n'],
    ]);
    const result = await checkSyntax(
      files,
      ['src/a.tsx', 'src/b.tsx', 'src/c.ts', 'src/styles.css'],
      { repair: true },
    );
    expect(result.repaired).toEqual(['src/a.tsx']);
    expect(files.get('src/a.tsx')).toContain('<br />');
    expect(result.diagnostics.map((d) => d.file)).toEqual(
      expect.arrayContaining(['src/b.tsx', 'src/c.ts']),
    );
    expect(result.diagnostics.every((d) => d.file !== 'src/untouched.tsx')).toBe(true);
    expect(result.diagnostics.find((d) => d.file === 'src/c.ts')).toMatchObject({
      line: 1,
      message: expect.stringContaining('(in: export const c = ;)'),
    });
  });

  it('never repairs a locked file, and repairs nothing without repair', async () => {
    const files = new Map([['src/a.tsx', page('      <br>')]]);
    const locked = await checkSyntax(files, ['src/a.tsx'], {
      repair: true,
      isLocked: () => true,
    });
    expect(locked.repaired).toEqual([]);
    expect(locked.diagnostics).toHaveLength(1);
    const plain = await checkSyntax(files, ['src/a.tsx'], { repair: false });
    expect(plain.repaired).toEqual([]);
    expect(files.get('src/a.tsx')).toContain('<br>');
  });
});
