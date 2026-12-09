import { APP_DATA_PATH, AppSchemaSchema, LIVE_DATA_FILE, SAMPLE_DATA_FILE } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { sampleAccess } from '../apps/runtime/runtime-data.service';
import { applySampleSchema, inferSchema, mergeSampleSchema, screenUse } from './sample-schema';

const seed = {
  profiles: [
    { $key: 'ana', ownerId: '$ana', name: 'Ana', age: 27, photos: ['pexels:portrait woman'] },
    { $key: 'me', ownerId: '$me', name: 'Sam', age: 30, photos: [] },
  ],
  likes: [{ fromId: '$ana', toId: '$me', liked: true }],
  matches: [{ $key: 'anaMatch', aId: '$ana', bId: '$me' }],
  messages: [
    { matchId: '$anaMatch', senderId: '$ana', text: 'Hi!', sentAt: '2026-11-08T18:20:00Z' },
  ],
  services: [{ $key: 'cut', name: 'Haircut', minutes: 30, price: 1800 }],
  slots: [{ serviceId: '$cut', day: '2026-11-12', time: '10:30' }],
};

const page = `import { useMutation, useRecords } from '@orngpages/site-kit';
export default function Book() {
  const slots = useRecords('slots', { where: { day }, sort: '-time' });
  const book = useMutation('slots');
  const { create } = useMutation('reports');
  const save = () => book.create({ serviceId: id, day, time, note: 'ok', paid: true });
  const flag = () => create({ reason: text, count: 3 });
  return null;
}`;

function project(extra: Record<string, string> = {}): Map<string, string> {
  return new Map(
    Object.entries({
      [APP_DATA_PATH]: SAMPLE_DATA_FILE,
      'app/seed.json': JSON.stringify(seed),
      'site.json': JSON.stringify({ pages: [{ path: '/', file: 'src/pages/Home.tsx' }] }),
      'src/pages/Home.tsx': page,
      ...extra,
    }),
  );
}

describe('K1: the schema an app on sample data gets from its seed and screens', () => {
  it('reads types, links, people and kinds from the seed', () => {
    const files = project();
    const schema = inferSchema(JSON.parse(files.get('app/seed.json')!), files);
    const c = schema.collections!;
    expect(c.profiles!.fields!.ownerId!.type).toBe('text');
    expect(c.profiles!.fields!.age!.type).toBe('number');
    expect(c.profiles!.fields!.photos!.type).toBe('images');
    expect(c.profiles!.titleField).toBe('name');
    expect(c.likes!.fields!.fromId!.type).toBe('text');
    expect(c.likes!.fields!.liked!.type).toBe('boolean');
    expect(c.messages!.fields!.matchId).toMatchObject({ type: 'relation', to: 'matches' });
    expect(c.messages!.fields!.sentAt!.type).toBe('datetime');
    expect(c.slots!.fields!.day!.type).toBe('date');
    expect(c.slots!.fields!.time!.type).toBe('time');
    expect(c.slots!.fields!.serviceId).toMatchObject({ type: 'relation', to: 'services' });
    // Rows naming a person are visitor data; a collection a screen writes is too; the rest is content.
    expect(c.likes!.kind).toBe('user-data');
    expect(c.slots!.kind).toBe('user-data');
    expect(c.services!.kind).toBe('content');
    // Fields a screen writes or filters on that the seed lacks, and a collection only a screen uses.
    expect(c.slots!.fields!.note!.type).toBe('text');
    expect(c.slots!.fields!.paid!.type).toBe('boolean');
    expect(c.reports).toMatchObject({ kind: 'user-data' });
    expect(c.reports!.fields!.count!.type).toBe('number');
    expect(AppSchemaSchema.safeParse(schema).success).toBe(true);
  });

  it('finds the screens a seed is used by', () => {
    const use = screenUse(project());
    expect([...use.used].toSorted()).toEqual(['reports', 'slots']);
    expect([...use.written].toSorted()).toEqual(['reports', 'slots']);
    expect([...use.fields.get('reports')!.keys()].toSorted()).toEqual(['count', 'reason']);
  });

  it('makes a record page from a screen reading useRecord', () => {
    const files = project({
      'src/pages/Recipe.tsx': `import { useRecord } from '@orngpages/site-kit';\nexport default function Recipe() { const recipe = useRecord('recipes'); return null; }`,
      'src/pages/List.tsx': `const link = '/recipes/' + recipe.slug;`,
      'app/seed.json': JSON.stringify({ recipes: [{ title: 'Soup', minutes: 20 }] }),
    });
    const schema = inferSchema(JSON.parse(files.get('app/seed.json')!), files);
    expect(schema.collections!.recipes).toMatchObject({
      pages: { path: '/recipes/:slug', file: 'src/pages/Recipe.tsx' },
      fields: { slug: { type: 'slug', from: 'title' } },
    });
    expect(AppSchemaSchema.safeParse(schema).success).toBe(true);
  });

  it('merges into the schema there: its types win, rules and access go, content a screen writes becomes visitor data', () => {
    const notes: string[] = [];
    const merged = mergeSampleSchema(
      {
        version: 1,
        collections: {
          slots: {
            label: 'Slots',
            kind: 'content',
            fields: { day: { type: 'text', read: 'signedIn' } },
            rules: { list: 'true' },
            access: 'public',
          },
        },
      },
      inferSchema(seed, project()),
      notes,
    );
    const slots = merged.collections!.slots!;
    expect(slots.fields!.day).toEqual({ type: 'text' });
    expect(slots.fields!.time!.type).toBe('time');
    expect(slots.kind).toBe('user-data');
    expect(slots.rules).toBeUndefined();
    expect(slots.access).toBeUndefined();
    expect(notes.join(' ')).toContain('rules and access were taken out');
  });

  it('writes app/schema.json only in sample mode, and never over a locked one', () => {
    const sample = project();
    expect(applySampleSchema(sample)).toEqual(['app/schema.json']);
    expect(applySampleSchema(sample)).toEqual([]);
    const live = project({ [APP_DATA_PATH]: LIVE_DATA_FILE });
    expect(applySampleSchema(live)).toEqual([]);
    expect(live.has('app/schema.json')).toBe(false);
    const locked = project();
    expect(applySampleSchema(locked, (path) => path === 'app/schema.json')).toEqual([]);
  });
});

describe('K2: a sample-mode preview runs every collection with open access', () => {
  it('opens the rules and field rules, keeps hidden fields hidden', () => {
    const collection = AppSchemaSchema.parse({
      version: 1,
      collections: {
        notes: {
          label: 'Notes',
          kind: 'user-data',
          fields: {
            body: { type: 'text', read: 'createdBy == auth.id' },
            email: { type: 'email' },
            secret: { type: 'text', hidden: true },
          },
          access: 'own',
        },
      },
    }).collections.notes!;
    const open = sampleAccess(collection);
    expect(open.rules).toEqual({
      list: 'true',
      view: 'true',
      create: 'true',
      update: 'true',
      delete: 'true',
    });
    expect(open.access).toBeUndefined();
    expect(open.fields.body).toEqual({ type: 'text' });
    expect(open.fields.email).toMatchObject({ personal: false });
    expect(open.fields.secret).toMatchObject({ hidden: true });
    expect(sampleAccess(collection)).toBe(open);
  });
});

describe("K1: a field a screen fills with the signed-in person's id", () => {
  const clubSeed = {
    members: [{ $key: 'sam', name: 'Sam' }],
    suggestions: [{ title: 'Pachinko', suggestedBy: '$sam' }],
  };
  const screens = new Map([
    [
      'src/pages/Home.tsx',
      `import { useAuth, useMutation } from '@orngpages/site-kit';
export default function Home() {
  const { user } = useAuth();
  const suggestions = useMutation('suggestions');
  const add = () => suggestions.create({ title: 'Alchemist', suggestedBy: user.id });
  return <button onClick={add}>Add</button>;
}`,
    ],
  ]);

  it('is a person id, not a link to a row (the book club, 2026-11-10)', () => {
    expect(screenUse(screens).accountIds.get('suggestions')).toEqual(new Set(['suggestedBy']));
    const inferred = inferSchema(clubSeed, screens);
    expect(inferred.collections?.suggestions?.fields?.suggestedBy?.type).toBe('text');
    expect(inferred.collections?.suggestions?.kind).toBe('user-data');
  });

  it('turns a link already in the schema into a person id, with a note', () => {
    const base = {
      version: 1,
      collections: {
        members: { label: 'Members', kind: 'content', fields: { name: { type: 'text' } } },
        suggestions: {
          label: 'Suggestions',
          kind: 'user-data',
          fields: { suggestedBy: { type: 'relation', to: 'members', label: 'Suggested by' } },
        },
      },
    } as Parameters<typeof mergeSampleSchema>[0];
    const notes: string[] = [];
    const merged = mergeSampleSchema(
      base,
      inferSchema(clubSeed, screens),
      notes,
      screenUse(screens).accountIds,
    );
    expect(merged.collections?.suggestions?.fields?.suggestedBy).toEqual({
      type: 'text',
      label: 'Suggested by',
    });
    expect(notes.join('\n')).toContain('suggestions.suggestedBy');
  });
});
