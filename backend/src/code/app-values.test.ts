import { APP_DATA_PATH, SAMPLE_DATA_FILE } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import {
  appValueWarnings,
  appWrites,
  fixAppWrites,
  followWrites,
  writeProblems,
  writeRefusals,
} from './app-values';

const SCHEMA = {
  version: 1,
  collections: {
    members: {
      label: 'Members',
      kind: 'user-data',
      access: 'members',
      fields: { name: { type: 'text', required: true } },
    },
    books: {
      label: 'Books',
      kind: 'user-data',
      access: 'members',
      fields: {
        title: { type: 'text', required: true },
        suggestedBy: { type: 'relation', to: 'members' },
        status: { type: 'select', options: ['Suggested', 'In progress', 'Read'] },
        pages: { type: 'integer' },
        finished: { type: 'boolean' },
        meetOn: { type: 'date' },
        votes: { type: 'integer', readonly: true },
        secret: { type: 'text', hidden: true },
      },
    },
  },
};

const ACTIONS = {
  version: 1,
  actions: { vote: { input: { bookId: 'id', score: 'number' }, roles: ['member'], steps: {} } },
};

function project(page: string, schema: unknown = SCHEMA, extra: Record<string, string> = {}) {
  return new Map<string, string>([
    ['app/schema.json', `${JSON.stringify(schema, null, 2)}\n`],
    ['app/actions.json', `${JSON.stringify(ACTIONS, null, 2)}\n`],
    ['app/auth.json', '{ "version": 1 }\n'],
    ['src/pages/Books.tsx', page],
    ...Object.entries(extra),
  ]);
}

const page = (
  body: string,
) => `import { useAction, useAuth, useMutation, useRecords } from '@orngpages/site-kit';

export default function Books() {
  const { user } = useAuth();
  const books = useRecords('books');
  const add = useMutation('books');
  ${body}
  return null;
}
`;

const messages = (files: ReadonlyMap<string, string>) =>
  writeProblems(files).map((problem) => `${problem.severity}: ${problem.message}`);

describe('appWrites', () => {
  it('finds creates, updates and runs with their values, by the nearest binding', () => {
    const source = `function A() {
  const save = useMutation('books');
  const { create: addMember } = useMutation<'members'>('members');
  const vote = useAction<{ ok: boolean }>('vote');
  save.create({ title, suggestedBy: user.id });
  save.update(book.id, { status: 'Read' });
  addMember({ ...form, name });
  vote.run({ bookId: book.id, score: 5 });
}
function B() {
  const save = useMutation('members');
  save.create({ name: 'Ana' });
}`;
    const { writes, uses } = appWrites('src/pages/A.tsx', source);
    expect(
      writes.map((write) => [
        write.method,
        write.target,
        write.entries.map((e) => e.key),
        write.spread,
      ]),
    ).toEqual([
      ['create', 'books', ['title', 'suggestedBy'], false],
      ['update', 'books', ['status'], false],
      ['create', 'members', ['name'], true],
      ['run', 'vote', ['bookId', 'score'], false],
      ['create', 'members', ['name'], false],
    ]);
    expect(uses.map((use) => use.name)).toEqual(['books', 'members', 'vote', 'members']);
    const first = writes[0]!.entries[1]!;
    expect(source.slice(first.valueAt, first.valueAt + first.value.length)).toBe('user.id');
  });
});

describe('writeProblems', () => {
  it('passes saves that match their fields', () => {
    const files = project(
      page(
        "void add.create({ title: 'Dune', suggestedBy: books.records[0]!.suggestedBy, status: 'Read', pages: 412, finished: true, meetOn: '2026-12-01' });",
      ),
    );
    expect(messages(files)).toEqual([]);
  });

  it("refuses a link fed the signed-in person's account id, with a retype fix", () => {
    const files = project(page("void add.create({ title: 'Dune', suggestedBy: user.id });"));
    const [problem] = writeProblems(files);
    expect(problem).toMatchObject({ severity: 'refuse', path: 'src/pages/Books.tsx', line: 7 });
    expect(problem!.message).toContain('books.suggestedBy links to a members record');
    expect(problem!.message).toContain('Make suggestedBy a text field in app/schema.json');
    expect(problem!.fix).toMatchObject({ kind: 'schema', change: 'text', field: 'suggestedBy' });
  });

  it('refuses a link fed a name, a literal or a text field', () => {
    for (const value of ["'Ana'", 'member.name', '3']) {
      const files = project(page(`void add.create({ title: 'Dune', suggestedBy: ${value} });`));
      expect(messages(files)).toEqual([
        expect.stringMatching(/^refuse: books\.suggestedBy links to/),
      ]);
    }
  });

  it('maps a select value named by a word, and refuses one outside the options', () => {
    const word = writeProblems(project(page("void add.update(id, { status: 'progress' });")));
    expect(word[0]).toMatchObject({
      severity: 'warn',
      fix: { kind: 'code', text: "'In progress'" },
    });
    const outside = writeProblems(project(page("void add.update(id, { status: 'Dropped' });")));
    expect(outside[0]).toMatchObject({
      severity: 'refuse',
      fix: { kind: 'schema', change: 'option', option: 'Dropped' },
    });
    expect(outside[0]!.message).toContain("options are 'Suggested', 'In progress', 'Read'");
  });

  it('fixes numbers, yes/no and dates sent as the wrong kind, and refuses what cannot be fixed', () => {
    const fixes = writeProblems(
      project(
        page(
          "void add.update(id, { pages: '412', finished: 'true', meetOn: new Date().toISOString() });",
        ),
      ),
    );
    expect(
      fixes.map((problem) => [
        problem.severity,
        problem.fix && 'text' in problem.fix ? problem.fix.text : null,
      ]),
    ).toEqual([
      ['warn', '412'],
      ['warn', 'true'],
      ['warn', 'new Date().toISOString().slice(0, 10)'],
    ]);
    expect(messages(project(page("void add.update(id, { pages: 'many' });")))).toEqual([
      expect.stringMatching(/^refuse: books\.pages is a number/),
    ]);
  });

  it('refuses a create without a required field, a readonly or hidden field, and leaves a spread alone', () => {
    expect(messages(project(page("void add.create({ status: 'Read' });")))).toEqual([
      expect.stringContaining('creates books without title, which app/schema.json marks required'),
    ]);
    expect(messages(project(page('void add.create({ ...form, status: form.status });')))).toEqual(
      [],
    );
    expect(messages(project(page("void add.update(id, { votes: 3, secret: 'x' });")))).toEqual([
      expect.stringContaining('books.votes is readonly'),
      expect.stringContaining('books.secret is hidden'),
    ]);
  });

  it('refuses a collection or action the app lacks, and checks action inputs', () => {
    const files = project(
      page(`const saved = useRecords('saved');
  const vote = useAction('vote');
  const rate = useAction('rate');
  void vote.run({ bookId: 'dune', scroe: 5 });`),
    );
    expect(messages(files)).toEqual([
      expect.stringContaining("useRecords('saved'): app/schema.json has no collection saved"),
      expect.stringContaining(
        "useAction('rate'): app/actions.json has no action rate (it has 'vote')",
      ),
      expect.stringContaining("vote's input bookId is a record's id, not 'dune'"),
      expect.stringContaining("sends scroe, which the action's input doesn't have"),
      expect.stringContaining("doesn't send score, which the action needs (number)"),
    ]);
    // A key in another case is renamed to the input it meant.
    const renamed = writeProblems(
      project(page("const vote = useAction('vote');\n  void vote.run({ bookID: id, score: 1 });")),
    );
    expect(renamed[0]!.fix).toMatchObject({ kind: 'code', text: 'bookId' });
    const sample = project(page("const rate = useAction('vote');"), SCHEMA, {
      [APP_DATA_PATH]: SAMPLE_DATA_FILE,
    });
    expect(messages(sample)).toEqual([
      expect.stringContaining('an app on sample data has no actions'),
    ]);
  });

  it('lists every problem as a build warning, except a key the type check already reports', () => {
    const files = project(
      page("void add.create({ title: 'Dune', suggestedBy: user.id, colour: 'red' });"),
    );
    const warnings = appValueWarnings(files, SCHEMA as never).map((warning) => warning.message);
    expect(warnings.some((message) => message.includes('books.suggestedBy links to'))).toBe(true);
    expect(warnings.some((message) => message.includes('no field colour'))).toBe(false);
  });
});

describe('fixAppWrites (the autofix)', () => {
  it('adds a collection a live page saves to, worked out from its use, with a note', () => {
    const files = project(
      page(`const save = useMutation('saved_books');
  const mine = useRecords('saved_books', { where: { ownerId: user.id }, sort: '-savedAt' });
  void save.create({ bookId: book.id, ownerId: user.id, savedAt: new Date().toISOString() });`),
    );
    files.delete('app/auth.json');
    const notes: string[] = [];
    const changed = fixAppWrites(files, ['src/pages/Books.tsx'], () => false, notes);
    expect(changed.toSorted()).toEqual(['app/auth.json', 'app/schema.json']);
    const schema = JSON.parse(files.get('app/schema.json')!) as typeof SCHEMA;
    expect((schema.collections as Record<string, unknown>).saved_books).toEqual({
      label: 'Saved books',
      kind: 'user-data',
      fields: {
        bookId: { type: 'text', label: 'Book id' },
        ownerId: { type: 'text', label: 'Owner id' },
        savedAt: { type: 'datetime', label: 'Saved at' },
      },
      access: 'own',
    });
    expect(notes[0]).toContain('added the collection saved_books');
    expect(writeProblems(files)).toEqual([]);
  });

  it('renames a collection named in another form, and makes a camelCase name snake_case', () => {
    const files = project(
      page(
        "const one = useRecords('book');\n  const fav = useMutation('favouriteBooks');\n  void fav.create({ bookId: one.records[0]!.id });",
      ),
    );
    const notes: string[] = [];
    fixAppWrites(files, ['src/pages/Books.tsx'], () => false, notes);
    const source = files.get('src/pages/Books.tsx')!;
    expect(source).toContain("useRecords('books')");
    expect(source).toContain("useMutation('favourite_books')");
    expect(JSON.parse(files.get('app/schema.json')!).collections.favourite_books.kind).toBe(
      'user-data',
    );
    expect(notes).toEqual([
      expect.stringContaining("the collection 'book' is now 'books'"),
      expect.stringContaining("the collection 'favouriteBooks' is now 'favourite_books'"),
      expect.stringContaining('added the collection favourite_books'),
    ]);
  });

  it('applies the value fixes in the changed pages only', () => {
    const body = "void add.update(id, { pages: '412', status: 'progress' });";
    const files = project(page(body), SCHEMA, { 'src/pages/Old.tsx': page(body) });
    const notes: string[] = [];
    expect(fixAppWrites(files, ['src/pages/Books.tsx'], () => false, notes)).toEqual([
      'src/pages/Books.tsx',
    ]);
    expect(files.get('src/pages/Books.tsx')).toContain("{ pages: 412, status: 'In progress' }");
    expect(files.get('src/pages/Old.tsx')).toContain("pages: '412'");
    expect(notes).toHaveLength(2);
  });

  it('in sample mode, changes the schema code owns so the screens save', () => {
    const files = project(page('void add.create({ suggestedBy: user.id, votes: 0 });'), SCHEMA, {
      [APP_DATA_PATH]: SAMPLE_DATA_FILE,
    });
    const notes: string[] = [];
    fixAppWrites(files, ['src/pages/Books.tsx'], () => false, notes);
    const books = JSON.parse(files.get('app/schema.json')!).collections.books.fields;
    expect(books.suggestedBy).toEqual({ type: 'text', label: 'Suggested by' });
    expect(books.title.required).toBeUndefined();
    expect(books.votes.readonly).toBeUndefined();
    expect(writeProblems(files)).toEqual([]);
  });

  it('leaves a locked page and a locked schema alone', () => {
    const files = project(
      page("const s = useMutation('saved');\n  void s.create({ pages: '3' });"),
    );
    const before = new Map(files);
    expect(fixAppWrites(files, ['src/pages/Books.tsx'], () => true)).toEqual([]);
    expect(files).toEqual(before);
  });
});

describe('followWrites and writeRefusals (the save gate)', () => {
  it('retypes a link this write defined when a page feeds it an account id', async () => {
    const files = project(page("void add.create({ title: 'Dune', suggestedBy: user.id });"));
    const result = await followWrites(new Map(), files);
    expect(result.fixes).toEqual([
      expect.objectContaining({ kind: 'retyped', collection: 'books', field: 'suggestedBy' }),
    ]);
    expect(
      JSON.parse(result.files.get('app/schema.json')!).collections.books.fields.suggestedBy.type,
    ).toBe('text');
    expect(result.problems).toEqual([]);
  });

  it('refuses the same save into a link already saved, with one diagnostic per page', async () => {
    const saved = project(page("void add.create({ title: 'Dune' });"));
    const files = project(
      page("void add.create({ title: 'Dune', suggestedBy: user.id, status: 'Dropped' });"),
    );
    const result = await followWrites(saved, files);
    expect(result.fixes).toEqual([]);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({ file: 'src/pages/Books.tsx', line: 7 });
    expect(result.problems[0]!.message).toMatch(
      /links to a members record.*Also: line 7: .*'Dropped'/,
    );
  });

  it("doesn't refuse a problem the saved project already had", () => {
    const files = project(page("void add.create({ title: 'Dune', suggestedBy: user.id });"));
    expect(writeRefusals(files, new Map(files))).toEqual([]);
    expect(writeRefusals(new Map(), files)).toHaveLength(1);
  });
});
