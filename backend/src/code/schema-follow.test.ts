import { describe, expect, it } from 'vitest';
import { followSchema, inferFieldType } from './schema-follow';

const schema = (collections: Record<string, Record<string, unknown>>) =>
  JSON.stringify({
    version: 1,
    collections: Object.fromEntries(
      Object.entries(collections).map(([name, fields]) => [
        name,
        { label: name, kind: 'user-data', fields, rules: {} },
      ]),
    ),
  });

/** A tsc diagnostic at the first `needle` in `source` (the column of `name` inside it). */
function at(file: string, source: string, needle: string, name: string, message: string) {
  const index = source.indexOf(needle) + needle.indexOf(name);
  const before = source.slice(0, index).split('\n');
  return { file, line: before.length, column: before.at(-1)!.length + 1, message };
}

describe('followSchema (BUILD-REVIEW J2)', () => {
  const page = `export default function Chat({ m, send }: any) {
  const { body } = m;
  send({ body, matchId: m.matchId, mood: 'happy' });
  return <p>{m.body} {m.tags.map((tag: string) => tag)} {m.createdAt}</p>;
}
`;
  const next = new Map([
    [
      'app/schema.json',
      schema({ messages: { text: { type: 'text' }, matchId: { type: 'text' } } }),
    ],
    ['src/pages/Chat.tsx', page],
  ]);
  const missing = (needle: string, name: string) =>
    at(
      'src/pages/Chat.tsx',
      page,
      needle,
      name,
      `Property '${name}' does not exist on type 'Messages'.`,
    );
  const diagnostics = [
    missing('{ body } = m', 'body'),
    at(
      'src/pages/Chat.tsx',
      page,
      'send({ body',
      'body',
      `Object literal may only specify known properties, and 'body' does not exist in type 'RecordInput<"messages">'.`,
    ),
    at(
      'src/pages/Chat.tsx',
      page,
      "mood: 'happy'",
      'mood',
      `Object literal may only specify known properties, and 'mood' does not exist in type 'RecordInput<"messages">'.`,
    ),
    missing('m.body', 'body'),
    missing('m.tags', 'tags'),
    missing('m.createdAt', 'createdAt'),
  ];

  it('renames an alias in the page (shorthands keep their variable) and adds what has no match', async () => {
    const result = await followSchema(new Map(), next, diagnostics);
    const chat = result.files.get('src/pages/Chat.tsx')!;
    expect(chat).toContain('const { text: body } = m;');
    expect(chat).toContain("send({ text: body, matchId: m.matchId, mood: 'happy' });");
    expect(chat).toContain('{m.text}');
    const fields = (
      JSON.parse(result.files.get('app/schema.json')!) as {
        collections: { messages: { fields: Record<string, { type: string }> } };
      }
    ).collections.messages.fields;
    expect(fields.mood?.type).toBe('text');
    expect(fields.tags?.type).toBe('json');
    // Built in to every record (J1): never added.
    expect(fields.createdAt).toBeUndefined();
    expect(result.fixes.map((fix) => `${fix.kind} ${fix.from ?? ''}${fix.field}`)).toEqual([
      'renamed bodytext',
      'added mood',
      'added tags',
    ]);
  });

  // WRITE CHECK: a key a page saves is followed in every collection (the API refuses a save with a field the
  // collection lacks); what a page only reads stays limited to the collections the write changed.
  it("follows only the saved keys in collections this write didn't change", async () => {
    const result = await followSchema(next, next, diagnostics);
    expect(result.fixes.map((fix) => `${fix.kind} ${fix.from ?? ''}${fix.field}`)).toEqual([
      'renamed bodytext',
      'added mood',
    ]);
    const chat = result.files.get('src/pages/Chat.tsx')!;
    expect(chat).toContain("send({ text: body, matchId: m.matchId, mood: 'happy' });");
    expect(chat).toContain('const { body } = m;');
    expect(chat).toContain('{m.body}');
  });

  it("doesn't turn one of two fields into the other (aId and bId)", async () => {
    const source = 'export const x = (m: any) => [m.aId, m.bId];\n';
    const files = new Map([
      ['app/schema.json', schema({ matches: { aId: { type: 'text' } } })],
      ['src/x.ts', source],
    ]);
    const result = await followSchema(new Map(), files, [
      at('src/x.ts', source, 'm.bId', 'bId', "Property 'bId' does not exist on type 'Matches'."),
    ]);
    expect(result.files.get('src/x.ts')).toBe(source);
    expect(result.fixes).toEqual([
      { kind: 'added', collection: 'matches', field: 'bId', type: 'text' },
    ]);
  });

  it('never changes a locked schema', async () => {
    const result = await followSchema(
      new Map(),
      next,
      diagnostics,
      (path) => path === 'app/schema.json',
    );
    expect(result.fixes).toEqual([]);
  });
});

describe('inferFieldType', () => {
  it('reads the type from use first, then the name', () => {
    expect(inferFieldType('sentAt')).toBe('datetime');
    expect(inferFieldType('isRead')).toBe('boolean');
    expect(inferFieldType('age')).toBe('number');
    expect(inferFieldType('photos')).toBe('images');
    expect(inferFieldType('avatarUrl')).toBe('image');
    expect(inferFieldType('bio')).toBe('longText');
    expect(inferFieldType('likedIds')).toBe('json');
    expect(inferFieldType('nickname')).toBe('text');
    expect(inferFieldType('scores', ['list'])).toBe('json');
    expect(inferFieldType('sentAt', ['number'])).toBe('number');
  });
});
