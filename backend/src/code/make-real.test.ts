import { APP_DATA_PATH, AppSchemaSchema, SAMPLE_DATA_FILE } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { parseMoveReply } from '../agent/runner/stages/make-real';
import { wantsMakeReal } from '../agent/runner/status-answers';
import { describeDecisions, makeRealFiles, makeRealReply, planMakeReal } from './make-real';

/** A small sample-mode app: members post on a public board and keep a private contact list with emails. */
function app(): Map<string, string> {
  return new Map([
    [APP_DATA_PATH, SAMPLE_DATA_FILE],
    [
      'site.json',
      JSON.stringify({ pages: [{ path: '/', file: 'src/pages/Home.tsx', render: 'app' }] }),
    ],
    [
      'app/schema.json',
      JSON.stringify({
        version: 1,
        collections: {
          posts: {
            label: 'Posts',
            kind: 'user-data',
            fields: { authorId: { type: 'text' }, body: { type: 'text' } },
          },
          contacts: {
            label: 'Contacts',
            kind: 'user-data',
            fields: { ownerId: { type: 'text' }, name: { type: 'text' }, email: { type: 'text' } },
          },
          topics: { label: 'Topics', kind: 'content', fields: { name: { type: 'text' } } },
        },
      }),
    ],
    [
      'app/seed.json',
      JSON.stringify({
        posts: [
          { authorId: '$ana', body: 'Hi all' },
          { authorId: '$me', body: 'Hello' },
        ],
        contacts: [{ ownerId: '$me', name: 'Bo', email: 'bo@example.com' }],
        topics: [{ name: 'News' }],
      }),
    ],
    [
      'src/pages/Home.tsx',
      `import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
export default function Home() {
  const { user } = useAuth();
  const posts = useRecords('posts', { limit: 50 });
  const contacts = useRecords('contacts', { where: { ownerId: user?.id ?? '' } });
  const post = useMutation('posts');
  return <button onClick={() => user && post.create({ authorId: user.id, body: 'x' })}>{posts.records.length + contacts.records.length}</button>;
}
`,
    ],
  ]);
}

describe('K3 make it real (code)', () => {
  it('decides who sees what from the sample data and the screens, and marks emails personal', () => {
    const plan = planMakeReal(app());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(describeDecisions(plan.decisions)).toEqual([
      'posts: public (shown to everyone)',
      'contacts: own (screens show each person their own)',
      'topics: public (the owner content)',
    ]);
    expect(plan.logic).toEqual([]);
    const contacts = plan.schema.collections.contacts!;
    expect(contacts.fields.email).toMatchObject({ personal: true, read: 'createdBy == auth.id' });
    // The field filled with the person's id is theirs alone and never changes.
    expect(plan.schema.collections.posts!.rules.create).toBe(
      'signedIn && data.authorId == auth.id',
    );
    expect(plan.schema.collections.posts!.rules.update).toContain("!changed('authorId')");
  });

  it('writes the schema, sign-in and the live data mode in one save', () => {
    const files = app();
    const plan = planMakeReal(files);
    if (!plan.ok) throw new Error(plan.reason);
    const write = makeRealFiles(files, plan);
    if ('error' in write) throw new Error(write.error);
    expect([...write.files.keys()].toSorted()).toEqual([
      'app/auth.json',
      'app/data.json',
      'app/schema.json',
    ]);
    expect(JSON.parse(write.files.get('app/data.json')!)).toEqual({ version: 1, mode: 'live' });
    expect(JSON.parse(write.files.get('app/auth.json')!)).toMatchObject({ signup: 'open' });
    expect(AppSchemaSchema.safeParse(JSON.parse(write.files.get('app/schema.json')!)).success).toBe(
      true,
    );
  });

  it('refuses an app that is already real', () => {
    const files = app();
    files.delete(APP_DATA_PATH);
    expect(planMakeReal(files)).toEqual({ ok: false, reason: 'The app already uses saved data.' });
  });

  it('tells the owner in plain words', () => {
    const plan = planMakeReal(app());
    if (!plan.ok) throw new Error(plan.reason);
    const text = makeRealReply(plan);
    expect(text).toContain('People now sign in with their email.');
    expect(text).toContain('Each person sees only their own contacts.');
    expect(text).toContain('Emails and phone numbers stay private.');
    expect(text).not.toMatch(/preset|schema|collection|rule|\u2014/i);
    expect(text).toContain('undo this change');
    // K3.6: set up right after the first build, unasked: no undo back to sample data is offered.
    expect(makeRealReply(plan, { auto: true })).not.toContain('undo');
  });
});

describe('K3 asking for it', () => {
  it.each([
    ['Make it real', true],
    ['can you set up accounts?', true],
    ['save data please', true],
    ['use real data now', true],
    ['make the button blue', false],
    ['add a page for real estate listings', false],
  ])('%s → %s', (text, wanted) => {
    expect(wantsMakeReal(text, null)).toBe(wanted);
  });

  it('the option and the Publish flow count, whatever the text', () => {
    expect(wantsMakeReal('anything', 'make-real')).toBe(true);
    expect(wantsMakeReal('anything', 'make-real-publish')).toBe(true);
  });
});

describe('K3 the model step reply', () => {
  it('keeps the actions file and screens only, and the owner line without em dashes', () => {
    const reply = parseMoveReply(
      'Here you go:\n```json\n' +
        JSON.stringify({
          files: [
            { path: 'app/actions.json', content: '{"version":1,"actions":{}}' },
            {
              path: 'src/pages/Home.tsx',
              content: 'export default function Home() { return null; }',
            },
            { path: 'app/schema.json', content: '{}' },
            { path: '../secrets.ts', content: '' },
          ],
          ownerLine:
            'A match now appears only when two people like each other ' +
            String.fromCodePoint(0x2014) +
            ' never before',
        }) +
        '\n```',
    );
    expect(reply && [...reply.files.keys()]).toEqual(['app/actions.json', 'src/pages/Home.tsx']);
    expect(reply?.ownerLine).toBe(
      'A match now appears only when two people like each other, never before.',
    );
  });

  it('is unusable without an actions file or as broken JSON', () => {
    expect(parseMoveReply('{"files":[{"path":"src/pages/Home.tsx","content":"x"}]}')).toBeNull();
    expect(parseMoveReply('no json here')).toBeNull();
  });
});
