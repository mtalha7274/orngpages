import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { WriteFilesInputSchema } from '@repo/shared';
import {
  fillMissingSummary,
  invalidArgsMessage,
  repairToolArgs,
  shortenLabels,
} from './tool-executor';
import { parseLooseJson } from './loose-json';

describe('repairToolArgs', () => {
  it('parses a list sent as a JSON string', () => {
    expect(repairToolArgs({ edits: '[{"path":"a.tsx","oldText":"x","newText":"y"}]' })).toEqual({
      edits: [{ path: 'a.tsx', oldText: 'x', newText: 'y' }],
    });
  });

  it('gives each edit the path named once at the top', () => {
    expect(repairToolArgs({ path: 'site.json', edits: [{ oldText: 'x', newText: 'y' }] })).toEqual({
      path: 'site.json',
      edits: [{ path: 'site.json', oldText: 'x', newText: 'y' }],
    });
  });

  it('leaves well-formed and non-JSON input alone', () => {
    expect(repairToolArgs({ edits: [{ path: 'a', oldText: 'x', newText: 'y' }] })).toBeNull();
    expect(repairToolArgs({ text: '[not json' })).toBeNull();
  });
});

const files = (text: string) => ({ files: text, summary: 'Built it' });
const issues = (args: unknown) => WriteFilesInputSchema.safeParse(args).error!.issues;

describe('a list sent as a JSON string (dating test 2026-11-10: a first build thrown away)', () => {
  it('reads it at any depth the schema wanted a list, even with an unescaped quote in the code', () => {
    // The model's slip: `gap-3">` left the attribute's closing quote unescaped inside the stringified array.
    const text =
      '[{"path": "src/pages/Chat.tsx", "content": "<div className=\\"flex gap-3">\\n  <p>Hi, \\"you\\"</p>\\n</div>"}]';
    const args = files(text);
    const repaired = repairToolArgs(args, issues(args));
    expect(WriteFilesInputSchema.safeParse(repaired).success).toBe(true);
    expect((repaired as { files: { content: string }[] }).files[0]!.content).toBe(
      '<div className="flex gap-3">\n  <p>Hi, "you"</p>\n</div>',
    );
  });

  it('reads raw line breaks inside a string', () => {
    expect(parseLooseJson('[{"path": "a.tsx", "content": "line 1\nline 2"}]')).toEqual({
      ok: true,
      value: [{ path: 'a.tsx', content: 'line 1\nline 2' }],
    });
  });

  it('keeps a string where the schema wants one, and a parse of the wrong shape', () => {
    const args = { files: '{"path": "a.tsx", "content": "x"}', summary: 'Built it' };
    expect(repairToolArgs(args, issues(args))).toBeNull();
  });

  it('says clearly what went wrong when the text really is not JSON, without the length noise', () => {
    const args = files('[{"path": "a.tsx", "content": "x"');
    const message = invalidArgsMessage(args, WriteFilesInputSchema.safeParse(args).error!);
    expect(message).toContain(
      "files arrived as a string instead of a list, and that string isn't valid JSON",
    );
    expect(message).toContain('Send files as a list itself, not a string');
    expect(message).not.toContain('Too big');
    expect(message).not.toContain('characters');
  });
});

describe('shortenLabels', () => {
  const schema = z.object({
    items: z.array(z.object({ title: z.string().max(80) })),
    reason: z.string().max(200).optional(),
    content: z.string().max(5000),
  });

  it('cuts labels over their limit to fit', () => {
    const args = { items: [{ title: 'x'.repeat(95) }], reason: 'y'.repeat(240), content: 'ok' };
    const shortened = shortenLabels(args, schema.safeParse(args).error!.issues);
    expect(schema.safeParse(shortened).success).toBe(true);
    expect((shortened as typeof args).items[0]!.title).toBe(`${'x'.repeat(79)}…`);
    expect(args.items[0]!.title).toHaveLength(95);
  });

  it('leaves code and anything else wrong to the error', () => {
    const long = { items: [], content: 'z'.repeat(5001) };
    expect(shortenLabels(long, schema.safeParse(long).error!.issues)).toBeNull();
    const mixed = { items: [{ title: 'x'.repeat(95) }] };
    expect(shortenLabels(mixed, schema.safeParse(mixed).error!.issues)).toBeNull();
  });
});

describe('fillMissingSummary (2026-11-11 eval)', () => {
  const missing = [
    { code: 'invalid_type', expected: 'string', path: ['summary'], message: 'expected string' },
  ] as unknown as z.core.$ZodIssue[];

  it('gives a call that only lacks its summary a plain one', () => {
    expect(
      fillMissingSummary({ collection: 'products', records: [] }, missing, 'add_records'),
    ).toEqual({
      collection: 'products',
      records: [],
      summary: 'Added sample records',
    });
    expect(fillMissingSummary({}, missing, 'update_theme')).toEqual({ summary: 'Saved a change' });
  });

  it('leaves other faults alone', () => {
    const other = [
      ...missing,
      { code: 'invalid_type', expected: 'array', path: ['records'], message: 'expected array' },
    ] as unknown as z.core.$ZodIssue[];
    expect(fillMissingSummary({}, other, 'add_records')).toBeNull();
    expect(fillMissingSummary({ summary: 5 }, missing, 'add_records')).toBeNull();
  });
});
