import { describe, expect, it } from 'vitest';
import {
  appAuthOf,
  appSchemaOf,
  arrive,
  type ArrivalIds,
  prepareRecord,
  prepareUser,
} from './package-import-data';

const OLD_PROJECT = '0190a000-0000-7000-8000-000000000001';
const NEW_PROJECT = '0190b000-0000-7000-8000-000000000002';
const BASE = 'https://assets.example.com';
const id = (n: number) => `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const fresh = (n: number) => `0190d000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const files = new Map([
  [
    'app/schema.json',
    JSON.stringify({
      version: 1,
      collections: {
        posts: {
          label: 'Posts',
          kind: 'content',
          fields: {
            title: { type: 'text', required: true },
            slug: { type: 'slug', from: 'title' },
            likes: { type: 'number' },
            author: { type: 'relation', to: 'authors' },
            tags: { type: 'relation', to: 'authors', many: true },
          },
        },
        authors: { label: 'Authors', kind: 'content', fields: { name: { type: 'text' } } },
      },
    }),
  ],
  [
    'app/auth.json',
    JSON.stringify({ version: 1, roles: ['member', 'staff'], defaultRole: 'member' }),
  ],
]);

function ids(): ArrivalIds {
  return {
    assets: new Map([[id(90), fresh(90)]]),
    all: new Map([
      [id(1), fresh(1)],
      [id(2), fresh(2)],
      [id(3), fresh(3)],
      [id(10), fresh(10)],
      [id(90), fresh(90)],
    ]),
    assetsBaseUrl: BASE,
    projectId: NEW_PROJECT,
  };
}

const record = (over: Partial<Parameters<typeof prepareRecord>[0]>) => ({
  id: id(1),
  collection: 'posts',
  data: {},
  createdBy: null,
  position: 0,
  stock: null,
  sample: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  ...over,
});

describe('package import data (OS6.5, S3)', () => {
  const schema = appSchemaOf(files);
  const moved = new Set([fresh(1), fresh(2), fresh(3)]);

  it('reads the site’s schema and auth from its files, and nothing from broken ones', () => {
    expect(Object.keys(schema!.collections)).toEqual(['posts', 'authors']);
    expect(appAuthOf(files)?.roles).toEqual(['member', 'staff']);
    expect(appSchemaOf(new Map([['app/schema.json', '{not json']]))).toBeNull();
    expect(appSchemaOf(new Map())).toBeNull();
  });

  it('remaps ids, keeps typed values, drops unknown fields and wrong types', () => {
    const out = prepareRecord(
      record({
        data: { title: 'Hello', likes: 'lots', ghost: 1, author: id(2), tags: [id(3), id(77)] },
        createdBy: id(10),
      }),
      schema,
      ids(),
      moved,
      new Map(),
    );
    expect(out.record?.id).toBe(fresh(1));
    expect(out.record?.data.title).toBe('Hello');
    expect(out.record?.data).not.toHaveProperty('ghost');
    expect(out.record?.data).not.toHaveProperty('likes');
    expect(out.record?.data.author).toBe(fresh(2));
    // id(77) never moved: the relation keeps only what did.
    expect(out.record?.data.tags).toEqual([fresh(3)]);
    expect(out.record?.createdBy).toBe(fresh(10));
    // ghost, likes, and the unmapped tag.
    expect(out.dropped).toBeGreaterThanOrEqual(3);
  });

  it('leaves out a record whose collection the site no longer has', () => {
    const out = prepareRecord(record({ collection: 'orders' }), schema, ids(), moved, new Map());
    expect(out.record).toBeNull();
  });

  it('gives a repeated slug a free one in its collection', () => {
    const taken = new Map<string, Set<string>>();
    const all = ids();
    const first = prepareRecord(
      record({ data: { title: 'A', slug: 'hello' } }),
      schema,
      all,
      moved,
      taken,
    );
    const second = prepareRecord(
      record({ id: id(2), collection: 'posts', data: { title: 'B', slug: 'hello' } }),
      schema,
      all,
      moved,
      taken,
    );
    expect(first.record?.slug).toBe('hello');
    expect(second.record?.slug).toBe('hello-2');
  });

  it('points image links and ids at the new project, and lists images that didn’t move', () => {
    const missing = new Set<string>();
    const out = arrive(
      {
        hero: `orngpages-asset:${id(90)}/1200.webp`,
        gone: `orngpages-asset:${id(91)}/1200.webp`,
        owner: id(10),
        [`__proto__`]: 'x',
      },
      ids(),
      missing,
    ) as Record<string, string>;
    expect(out.hero).toBe(`${BASE}/assets/${NEW_PROJECT}/${fresh(90)}/1200.webp`);
    expect(out.owner).toBe(fresh(10));
    expect(missing.size).toBe(1);
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(false);
    expect(JSON.stringify(out)).not.toContain(OLD_PROJECT);
  });

  it('gives a visitor account a role the site has, and never carries a token or hash', () => {
    const auth = appAuthOf(files);
    const kept = prepareUser(
      { id: id(10), email: 'Ann@Example.com', role: 'staff', extra: { name: 'Ann' } },
      fresh(10),
      auth,
    );
    expect(kept).toEqual({
      value: { name: 'Ann', id: fresh(10), email: 'ann@example.com', role: 'staff' },
      roleChanged: false,
    });
    const changed = prepareUser(
      {
        id: id(11),
        email: 'bob@example.com',
        role: 'admin',
        extra: { sessionToken: 'x', passwordHash: 'y', id: 'evil', name: 'Bob' },
      },
      fresh(11),
      auth,
    );
    expect(changed.roleChanged).toBe(true);
    expect(changed.value).toEqual({
      name: 'Bob',
      id: fresh(11),
      email: 'bob@example.com',
      role: 'member',
    });
  });
});
