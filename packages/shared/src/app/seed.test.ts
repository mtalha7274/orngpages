import { describe, expect, it } from 'vitest';
import { AppSchemaSchema } from './schema';
import {
  checkSeedRow,
  formatSeed,
  listedCollections,
  mergeSeeds,
  parseSeed,
  resolveSeed,
  seedPeople,
  seedPhotoQueries,
  seedTryIt,
  thinSeedCollections,
  withPhotos,
  type SeedIds,
} from './seed';

const schema = AppSchemaSchema.parse({
  version: 1,
  collections: {
    profiles: {
      label: 'Profiles',
      kind: 'user-data',
      titleField: 'name',
      access: 'members',
      fields: {
        ownerId: { type: 'text', required: true },
        name: { type: 'text', required: true },
        age: { type: 'integer' },
        photos: { type: 'images' },
      },
    },
    likes: {
      label: 'Likes',
      kind: 'user-data',
      access: 'own',
      fields: { fromId: { type: 'text', required: true }, toId: { type: 'text', required: true } },
    },
    matches: {
      label: 'Matches',
      kind: 'user-data',
      access: 'participants:aId,bId',
      fields: { aId: { type: 'text', required: true }, bId: { type: 'text', required: true } },
    },
    messages: {
      label: 'Messages',
      kind: 'user-data',
      access: 'participants:matchId',
      fields: {
        match: { type: 'relation', to: 'matches' },
        matchId: { type: 'text' },
        senderId: { type: 'text', required: true },
        text: { type: 'text', required: true },
      },
    },
    tips: { label: 'Tips', kind: 'content', fields: { title: { type: 'text', required: true } } },
  },
});

/** Like rows from (from, to, liked) triples; `false` marks a pass. */
const likes = (rows: [string, string, boolean?][]) =>
  rows.map(([from, to, liked]) => ({
    fromId: `$${from}`,
    toId: `$${to}`,
    ...(liked === false ? { liked: false } : {}),
  }));

const seedText = JSON.stringify({
  profiles: [
    { $key: 'ana', ownerId: '$ana', name: 'Ana', age: 27, photos: ['pexels:portrait woman'] },
    { $key: 'ben', ownerId: '$ben', name: 'Ben', age: 'thirty', photos: ['pexels:portrait man'] },
    { $key: 'me', ownerId: '$me', name: 'Sam', photos: ['pexels:portrait woman'] },
  ],
  likes: [{ fromId: '$ana', toId: '$me' }],
  matches: [{ $key: 'anaMatch', aId: '$ana', bId: '$me' }],
  messages: [
    { match: '$anaMatch', matchId: '$anaMatch', senderId: '$ana', text: 'Coffee this week?' },
    { match: '$ana', senderId: '$me', text: 'Sure', mood: 'happy' },
  ],
  rooms: [{ title: 'waits for its schema' }],
});

const ids: SeedIds = {
  person: (key) => `user:${key}`,
  row: (collection, key) => `row:${collection}:${key}`,
};

describe('app seed (J4)', () => {
  it('parses leniently and finds the people', () => {
    expect(parseSeed('not json').problems[0]).toMatch(/isn't valid JSON/);
    expect(parseSeed('{"a": 1}').problems).toEqual(['a should be a list of rows']);
    const { seed, problems } = parseSeed(seedText);
    expect(problems).toEqual([]);
    expect(seedPeople(seed, schema)).toEqual([
      { key: 'me', me: true, name: 'Sam' },
      { key: 'ana', me: false, name: 'Ana' },
      { key: 'ben', me: false, name: 'Ben' },
    ]);
  });

  it('resolves people, rows and relations, and sets createdBy so own and participants presets show the rows', () => {
    const { seed } = parseSeed(seedText);
    const resolved = resolveSeed(seed, schema, ids);
    expect(resolved.waiting).toEqual(['rooms']);
    const like = resolved.rows.find((row) => row.collection === 'likes')!;
    expect(like.values).toEqual({ fromId: 'user:ana', toId: 'user:me' });
    expect(like.createdBy).toBe('user:ana');
    expect(like.me).toBe(true);
    const profile = resolved.rows.find((row) => row.key === 'ana')!;
    expect(profile.createdBy).toBe('user:ana');
    const message = resolved.rows.find((row) => row.collection === 'messages')!;
    // A row key in a text field is that row's id; in a relation, too.
    expect(message.values.matchId).toBe('row:matches:anaMatch');
    expect(message.values.match).toBe('row:matches:anaMatch');
    expect(message.createdBy).toBe('user:ana');
    // A relation to the wrong collection and an unknown field are left out, with a line each.
    expect(resolved.problems).toEqual([
      "messages[1].match: $ana isn't a matches row",
      "messages[1].mood isn't a field of messages",
    ]);
    expect(
      resolved.rows.find((row) => row.collection === 'messages' && row.index === 1)!.createdBy,
    ).toBe('user:me');
  });

  it('swaps photos per use and checks values against the schema', () => {
    const { seed } = parseSeed(seedText);
    const resolved = resolveSeed(seed, schema, ids);
    expect(seedPhotoQueries(resolved.rows)).toEqual(['portrait woman', 'portrait man']);
    const rows = withPhotos(resolved.rows, (query, use) =>
      query === 'portrait man' ? null : `https://images.pexels.com/photos/${use + 1}/a.jpeg`,
    );
    expect(rows.find((row) => row.key === 'me')!.values.photos).toEqual([
      'https://images.pexels.com/photos/2/a.jpeg',
    ]);
    expect(rows.find((row) => row.key === 'ben')!.values.photos).toEqual([]);
    const problems: string[] = [];
    const ben = checkSeedRow(
      schema.collections.profiles!,
      rows.find((row) => row.key === 'ben')!,
      problems,
    );
    expect(ben?.data.name).toBe('Ben');
    expect(ben?.data.age).toBeUndefined();
    expect(problems[0]).toMatch(/profiles\[1\]: .*age/);
  });

  it('finds listed collections that need more rows, merges a top-up and gives a concrete first thing to try', () => {
    const { seed } = parseSeed(seedText);
    const files = new Map([
      [
        'src/pages/Home.tsx',
        "const { records } = useRecords('profiles', { limit: 20 }); useQuery('tips');",
      ],
      ['src/pages/Chat.tsx', "useLiveQuery<'messages'>('messages'); useRecords('nope')"],
    ]);
    const listed = listedCollections(files, schema);
    expect(listed).toEqual(['profiles', 'tips', 'messages']);
    expect(thinSeedCollections(seed, schema, listed)).toEqual(['profiles', 'tips', 'messages']);
    const merged = mergeSeeds(seed, {
      tips: [{ title: 'Be kind' }],
      profiles: [{ $key: 'ana', name: 'Dup' }],
    });
    expect(merged.tips).toHaveLength(1);
    expect(merged.profiles).toHaveLength(3);
    expect(parseSeed(formatSeed(merged)).seed).toEqual(merged);
    // Ana already matched with $me, so the like back is no news: the chat is the thing to try.
    expect(seedTryIt(seed, schema)).toBe('open your conversation with Ana and send a reply.');
    expect(seedTryIt({ tips: [{ title: 'a' }, { title: 'b' }] }, schema)).toBe(
      'open the preview: it starts with 2 sample tips to try things on.',
    );
  });

  it('names only someone who likes $me, whom $me has not answered and is not matched with (dev Connections 2026-11-10)', () => {
    const people = ['ayesha', 'sana', 'zoya', 'omar', 'hassan'].map((key) => ({
      $key: key,
      ownerId: `$${key}`,
      name: key[0]!.toUpperCase() + key.slice(1),
    }));
    const connections = {
      profiles: people,
      likes: likes([
        ['ayesha', 'me'],
        ['me', 'ayesha'],
        ['me', 'omar', false],
        ['sana', 'me'],
        ['me', 'sana'],
        ['omar', 'me'],
        ['zoya', 'me', false],
        ['hassan', 'me'],
        ['hassan', 'zoya'],
      ]),
      matches: [
        { aId: '$me', bId: '$ayesha' },
        { aId: '$me', bId: '$sana' },
        { aId: '$zoya', bId: '$hassan' },
      ],
    };
    // Ayesha and Sana: answered and matched. Omar: answered (a pass). Zoya: passed on $me. Hassan: waiting.
    const withLiked = AppSchemaSchema.parse({
      ...schema,
      collections: {
        ...schema.collections,
        likes: {
          ...schema.collections.likes,
          fields: { ...schema.collections.likes!.fields, liked: { type: 'boolean' } },
        },
      },
    });
    expect(seedTryIt(connections, withLiked)).toBe(
      "like Hassan back. Hassan already likes you, so it's a match.",
    );
    // Nobody left waiting: no "like back" line at all.
    const answered = { ...connections, likes: connections.likes.slice(0, 7) };
    expect(seedTryIt(answered, withLiked)).not.toContain(' back. ');
  });
});
