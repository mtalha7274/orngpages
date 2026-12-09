import { describe, expect, it } from 'vitest';
import {
  accessRules,
  appTypesDeclaration,
  AppSchemaSchema,
  checkRecordInput,
  compileRuleToSql,
  evaluateRule,
  exposesCreatedBy,
  loadRule,
  renameExistsFields,
  resolveAccess,
  ruleSource,
  runAccessTests,
  toPublicRecord,
  type AppSchema,
  type RuleCaller,
  type RuleOperation,
  type RuleRecord,
} from './index';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const C = '00000000-0000-7000-8000-00000000000c';
const MATCH = '00000000-0000-7000-8000-0000000000e1';
const now = new Date('2030-01-01T00:00:00Z');

/** The dating app of the build review (2026-11-09), written with presets. */
const DATING = AppSchemaSchema.parse({
  version: 1,
  collections: {
    members: {
      label: 'Members',
      kind: 'user-data',
      access: 'members',
      fields: { name: { type: 'text' }, age: { type: 'integer' }, photo: { type: 'image' } },
    },
    likes: {
      label: 'Likes',
      kind: 'user-data',
      access: 'participants:createdBy,toId',
      fields: { toId: { type: 'text' } },
    },
    matches: {
      label: 'Matches',
      kind: 'user-data',
      access: 'participants:aId,bId',
      fields: { aId: { type: 'text' }, bId: { type: 'text' } },
    },
    messages: {
      label: 'Messages',
      kind: 'user-data',
      access: 'participants:matchId',
      fields: { matchId: { type: 'text' }, text: { type: 'text' } },
    },
  },
});

function record(
  data: Record<string, unknown>,
  createdBy: string | null = null,
  id = '00000000-0000-7000-8000-000000000001',
): RuleRecord {
  return { id, data, stock: null, createdAt: now, updatedAt: now, createdBy };
}

function caller(id: string | null, data?: Record<string, unknown>): RuleCaller {
  return {
    isOwner: false,
    auth: id ? { id, role: 'member' } : null,
    data,
    now,
    related: { matches: [{ id: MATCH, data: { aId: A, bId: B } }] },
  };
}

function allows(
  schema: AppSchema,
  name: string,
  operation: RuleOperation,
  row: RuleRecord,
  who: RuleCaller,
): boolean {
  const collection = schema.collections[name]!;
  const source = ruleSource(collection, operation, schema);
  const rule = loadRule(source, operation, collection);
  // Every rule a preset gives also compiles to SQL (the runtime's path).
  expect(compileRuleToSql(rule, collection, who, { alias: 'r' }).sql).toBeTruthy();
  return evaluateRule(rule, collection, row, who);
}

/** A create as the runtime checks it: the record is the incoming values, added by the caller. */
function mayCreate(schema: AppSchema, name: string, values: Record<string, unknown>, by: string) {
  return allows(schema, name, 'create', record(values, by), caller(by, values));
}

const user = (access: unknown) =>
  ({ label: 'Posts', kind: 'user-data', access, fields: { title: { type: 'text' } } }) as const;

function issues(collection: Record<string, unknown>): string[] {
  const parsed = AppSchemaSchema.safeParse({
    version: 1,
    collections: { things: { label: 'Things', fields: { name: { type: 'text' } }, ...collection } },
  });
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}

describe('access presets (BUILDER-ENHANCEMENTS J7)', () => {
  it('gives each preset its rules, and passes the access tests', () => {
    const schema = AppSchemaSchema.parse({
      version: 1,
      collections: {
        open: user('public'),
        club: user('members'),
        diary: user('own'),
        notes: user('owner'),
        board: user({ read: 'members', write: 'members' }),
        wall: user({ read: 'public', write: 'own' }),
        products: {
          label: 'Products',
          kind: 'content',
          access: 'public',
          fields: { name: { type: 'text' } },
        },
      },
    });
    const rules = (name: string) => resolveAccess(schema).collections[name]!.rules;
    expect(rules('open')).toEqual({
      list: 'true',
      view: 'true',
      create: 'signedIn',
      update: 'createdBy == auth.id',
      delete: 'createdBy == auth.id',
    });
    expect(rules('club').list).toBe('signedIn');
    expect(rules('diary')).toMatchObject({ list: 'createdBy == auth.id', create: 'signedIn' });
    expect(rules('notes')).toMatchObject({ list: 'owner', create: 'owner' });
    expect(rules('board')).toMatchObject({ update: 'signedIn', delete: 'signedIn' });
    expect(rules('wall')).toMatchObject({ list: 'true', update: 'createdBy == auth.id' });
    expect(rules('products')).toEqual({
      list: 'true',
      view: 'true',
      create: 'owner',
      update: 'owner',
      delete: 'owner',
    });
    expect(runAccessTests(schema).failures).toEqual([]);
    const report = runAccessTests(schema).report;
    expect(report.public.map((entry) => entry.collection).toSorted()).toEqual([
      'open',
      'products',
      'wall',
    ]);

    const diary = schema.collections.diary!;
    const mine = record({ title: 'x' }, A);
    expect(allows(schema, 'diary', 'view', mine, caller(A))).toBe(true);
    expect(allows(schema, 'diary', 'view', mine, caller(B))).toBe(false);
    expect(allows(schema, 'diary', 'update', mine, caller(B, { title: 'y' }))).toBe(false);
    expect(allows(schema, 'club', 'list', mine, caller(null))).toBe(false);
    expect(allows(schema, 'open', 'list', mine, caller(null))).toBe(true);
    expect(exposesCreatedBy(diary)).toBe(true);
    expect(exposesCreatedBy(schema.collections.open!)).toBe(false);
    expect(exposesCreatedBy(schema.collections.products!)).toBe(false);
  });

  it('lets a hand-written rule win for its operation only', () => {
    const schema = AppSchemaSchema.parse({
      version: 1,
      collections: {
        posts: {
          label: 'Posts',
          kind: 'user-data',
          access: 'members',
          rules: { list: "status == 'live'" },
          fields: { status: { type: 'select', options: ['draft', 'live'] } },
        },
      },
    });
    const posts = schema.collections.posts!;
    expect(ruleSource(posts, 'list', schema)).toBe("status == 'live'");
    expect(ruleSource(posts, 'view', schema)).toBe('signedIn');
    expect(resolveAccess(schema).collections.posts!.rules.list).toBe("status == 'live'");
  });

  it('refuses presets that make no sense, in words the model fixes in one try', () => {
    expect(issues({ kind: 'content', access: 'members' })[0]).toContain('"kind": "user-data"');
    expect(issues({ kind: 'user-data', access: 'friends' })[0]).toContain(
      'public, members, own, participants',
    );
    expect(issues({ kind: 'user-data', access: 'participants:aId,bId' })[0]).toContain(
      'there is no field "aId"',
    );
    expect(issues({ kind: 'user-data', access: 'signed-in' })).toEqual([]);
  });

  it('keeps a dating app private between the two people in a match', () => {
    expect(runAccessTests(DATING).failures).toEqual([]);
    // Nobody signed out sees anything; members see profiles.
    const profile = record({ name: 'Ana' }, B);
    expect(allows(DATING, 'members', 'list', profile, caller(null))).toBe(false);
    expect(allows(DATING, 'members', 'list', profile, caller(C))).toBe(true);
    expect(allows(DATING, 'members', 'update', profile, caller(C, { name: 'x' }))).toBe(false);

    // A like is seen by the one who liked and the one liked, nobody else.
    const like = record({ toId: B }, A);
    expect(allows(DATING, 'likes', 'list', like, caller(A))).toBe(true);
    expect(allows(DATING, 'likes', 'list', like, caller(B))).toBe(true);
    expect(allows(DATING, 'likes', 'list', like, caller(C))).toBe(false);
    expect(mayCreate(DATING, 'likes', { toId: B }, A)).toBe(true);
    expect(allows(DATING, 'likes', 'delete', like, caller(B))).toBe(false);
    expect(allows(DATING, 'likes', 'delete', like, caller(A))).toBe(true);

    // Only the two people read a match; nobody makes a match for others.
    const match = record({ aId: A, bId: B }, A, MATCH);
    expect(allows(DATING, 'matches', 'view', match, caller(A))).toBe(true);
    expect(allows(DATING, 'matches', 'view', match, caller(B))).toBe(true);
    expect(allows(DATING, 'matches', 'view', match, caller(C))).toBe(false);
    expect(mayCreate(DATING, 'matches', { aId: A, bId: B }, C)).toBe(false);
    expect(mayCreate(DATING, 'matches', { aId: A, bId: B }, A)).toBe(true);
    expect(allows(DATING, 'matches', 'update', match, caller(A, { aId: C, bId: B }))).toBe(false);
    expect(allows(DATING, 'matches', 'update', match, caller(A, { aId: A, bId: C }))).toBe(false);
    expect(allows(DATING, 'matches', 'delete', match, caller(B))).toBe(true);
    expect(allows(DATING, 'matches', 'delete', match, caller(C))).toBe(false);

    // Only the two people read and post in the match's chat; each edits only what they wrote.
    const message = record({ matchId: MATCH, text: 'Hi' }, A);
    expect(allows(DATING, 'messages', 'list', message, caller(A))).toBe(true);
    expect(allows(DATING, 'messages', 'list', message, caller(B))).toBe(true);
    expect(allows(DATING, 'messages', 'list', message, caller(C))).toBe(false);
    expect(allows(DATING, 'messages', 'list', message, caller(null))).toBe(false);
    expect(mayCreate(DATING, 'messages', { matchId: MATCH, text: 'Hey' }, B)).toBe(true);
    expect(mayCreate(DATING, 'messages', { matchId: MATCH, text: 'Hey' }, C)).toBe(false);
    expect(
      allows(DATING, 'messages', 'update', message, caller(B, { matchId: MATCH, text: 'x' })),
    ).toBe(false);
    expect(
      allows(DATING, 'messages', 'update', message, caller(A, { matchId: MATCH, text: 'x' })),
    ).toBe(true);
    expect(ruleSource(DATING.collections.messages!, 'list', DATING)).toBe(
      "exists('matches', 'id', matchId, 'aId', auth.id) || exists('matches', 'id', matchId, 'bId', auth.id)",
    );
  });

  it('adds the mutual like with one hand rule on top of the preset', () => {
    const schema = AppSchemaSchema.parse({
      ...DATING,
      collections: {
        ...DATING.collections,
        matches: {
          ...DATING.collections.matches!,
          rules: {
            create:
              "data.aId == auth.id && exists('likes', 'createdBy', data.bId, 'toId', auth.id)",
          },
        },
      },
    });
    const matches = schema.collections.matches!;
    const rule = loadRule(ruleSource(matches, 'create', schema), 'create', matches);
    const values = { aId: A, bId: B };
    const by = (related: RuleRecord[]) => ({
      ...caller(A, values),
      related: {
        likes: related.map((row) => ({ id: row.id, data: row.data, createdBy: row.createdBy })),
      },
    });
    expect(evaluateRule(rule, matches, record(values, A), by([]))).toBe(false);
    expect(evaluateRule(rule, matches, record(values, A), by([record({ toId: A }, B)]))).toBe(true);
    expect(compileRuleToSql(rule, matches, by([]), { alias: 'r' }).sql).toContain(
      'related."createdBy"::text',
    );
    expect(ruleSource(matches, 'list', schema)).toBe('aId == auth.id || bId == auth.id');
  });

  it('goes through a profile a visitor added when a participant is a relation', () => {
    const schema = AppSchemaSchema.parse({
      version: 1,
      collections: {
        profiles: {
          label: 'Profiles',
          kind: 'user-data',
          access: 'members',
          fields: { name: { type: 'text' } },
        },
        bookings: {
          label: 'Bookings',
          kind: 'user-data',
          access: 'participants:createdBy,barber',
          fields: { barber: { type: 'relation', to: 'profiles' } },
        },
      },
    });
    expect(accessRules(schema.collections.bookings!, schema).rules.list).toBe(
      "createdBy == auth.id || exists('profiles', 'id', barber, 'createdBy', auth.id)",
    );
    expect(runAccessTests(schema).failures).toEqual([]);
  });
});

describe('built-in fields (BUILDER-ENHANCEMENTS J1)', () => {
  it('are in the generated types, createdBy only where signed-in people alone read', () => {
    const types = appTypesDeclaration(DATING);
    const messages = /interface Messages \{[\s\S]*?\n\}/.exec(types)![0];
    expect(messages).toContain('createdAt: string;');
    expect(messages).toContain('updatedAt: string;');
    expect(messages).toContain('createdBy: string | null;');
    const open = appTypesDeclaration(
      AppSchemaSchema.parse({
        version: 1,
        collections: {
          posts: {
            label: 'Posts',
            kind: 'user-data',
            access: 'public',
            fields: { t: { type: 'text' } },
          },
        },
      }),
    );
    expect(open).toContain('createdAt: string;');
    expect(open).not.toContain('createdBy');
  });

  it('are in public records, never refused on input, and usable in rules', () => {
    const posts = DATING.collections.messages!;
    const published = toPublicRecord(posts, record({ matchId: MATCH, text: 'Hi' }, A));
    expect(published.createdAt).toBe(now.toISOString());
    expect(published).not.toHaveProperty('createdBy');
    const input = checkRecordInput(
      posts,
      { text: 'Hi', matchId: MATCH, createdAt: now.toISOString(), id: 'x', createdBy: B },
      { partial: false },
    );
    expect(input.problems).toEqual([]);
    expect(input.values.data).toEqual({ text: 'Hi', matchId: MATCH });
    const own = loadRule('createdBy == auth.id', 'view', posts);
    expect(evaluateRule(own, posts, record({}, A), caller(A))).toBe(true);
    expect(compileRuleToSql(own, posts, caller(A), { alias: 'r' }).sql).toContain(
      '"r"."createdBy"::text',
    );
    expect(() => loadRule('data.createdBy == auth.id', 'create', posts)).toThrow(
      'the platform sets createdBy',
    );
  });

  it("reads `<target>Id` in exists() as the target's id, the rest of the rule untouched", () => {
    const rule = "signedIn && exists('matches', \"matchId\", data.matchId, 'aId', auth.id)";
    expect(renameExistsFields(rule, (target, field) => (field === 'matchId' ? 'id' : null))).toBe(
      "signedIn && exists('matches', 'id', data.matchId, 'aId', auth.id)",
    );
    expect(renameExistsFields('exists(', () => 'id')).toBe('exists(');
  });

  it('K3: an action holding the create grant turns the preset direct create off', () => {
    const matches = DATING.collections.matches!;
    expect(accessRules(matches, DATING).rules.create).toBe(
      'signedIn && (data.aId == auth.id || data.bId == auth.id)',
    );
    const granted = { ...matches, actionAccess: { create: ['swipe'] } };
    const rules = accessRules(granted, DATING).rules;
    expect(rules.create).toBe('owner');
    // Reading, changing and deleting stay the preset's: the two people still see their match.
    expect(rules.view).toBe(accessRules(matches, DATING).rules.view);
    expect(rules.update).toBe(accessRules(matches, DATING).rules.update);
    const schema = AppSchemaSchema.parse({
      ...DATING,
      collections: { ...DATING.collections, matches: granted },
    });
    const create = loadRule(
      ruleSource(schema.collections.matches!, 'create', schema),
      'create',
      granted,
    );
    expect(evaluateRule(create, granted, record({ aId: A, bId: B }, A), caller(A))).toBe(false);
  });
});
