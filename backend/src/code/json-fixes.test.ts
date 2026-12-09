import { AppActionsSchema, AppAuthSchema, AppSchemaSchema } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { fixJsonFiles, lenientJson } from './json-fixes';

describe('lenientJson (BQ1.1)', () => {
  it.each([
    [
      'comments and trailing commas',
      '{\n  // the version\n  "version": 1, /* why */\n  "a": [1, 2,],\n}',
    ],
    ['a missing comma at a line break', '{\n  "version": 1\n  "a": [1, 2]\n}'],
    ['a fence', '```json\n{ "version": 1, "a": [1, 2] }\n```'],
    ['an escaped file', '{\\"version\\": 1, \\"a\\": [1, 2]}'],
    ['one JSON string', '"{\\"version\\": 1, \\"a\\": [1, 2]}"'],
  ])('reads %s', (_, text) => {
    expect(lenientJson(text)).toEqual({ value: { version: 1, a: [1, 2] } });
  });

  it('leaves strings alone and gives up on what it cannot read', () => {
    expect(lenientJson('{ "url": "https://x.dev/a,}" }')).toEqual({
      value: { url: 'https://x.dev/a,}' },
    });
    expect(lenientJson('{version_placeholder}')).toBeNull();
  });
});

describe('fixJsonFiles (BQ1.2)', () => {
  it("fixes the schema's safe mistakes so it validates, and adds sign-in for visitor data", () => {
    const schema = {
      version: 1,
      collections: {
        user_profiles: {
          kind: 'user-data',
          titleField: 'title',
          fields: {
            name: { type: 'text' },
            createdAt: { type: 'datetime' },
            interests: { type: 'json', required: true },
            photos: { type: 'json', schema: 'string[]' },
            plan: { type: 'select', options: ['free', 'pro'], default: 'gold' },
          },
          rules: { list: 'auth != null' },
        },
      },
    };
    const files = new Map([['app/schema.json', `${JSON.stringify(schema)},`]]);
    expect(fixJsonFiles(files, ['app/schema.json'])).toEqual(['app/schema.json', 'app/auth.json']);
    const fixed = JSON.parse(files.get('app/schema.json')!) as typeof schema;
    const profiles = fixed.collections.user_profiles as Record<string, unknown> & {
      fields: Record<string, unknown>;
    };
    expect(profiles.label).toBe('User profiles');
    expect(profiles.titleField).toBe('name');
    expect(profiles.fields.createdAt).toBeUndefined();
    expect(profiles.fields.interests).toEqual({ type: 'json' });
    expect(profiles.fields.photos).toEqual({ type: 'images' });
    expect(profiles.fields.plan).toEqual({ type: 'select', options: ['free', 'pro'] });
    expect(AppSchemaSchema.safeParse(fixed).success).toBe(true);
    expect(JSON.parse(files.get('app/auth.json')!)).toEqual({ version: 1 });
  });

  it('leaves valid files exactly as written', () => {
    const files = new Map([['site.json', '{"pages":[]}']]);
    expect(fixJsonFiles(files, ['site.json'])).toEqual([]);
    expect(files.get('site.json')).toBe('{"pages":[]}');
  });
});

// BQ9: the 2026-10-18 benchmark's refused app files, as the model wrote them.
describe('fixJsonFiles: actions and sign-in (BQ9)', () => {
  it('reads an op written as a key, the value under another name, and form-style input types', () => {
    const actions = {
      version: '1',
      actions: {
        requestTable: {
          label: 'Book a table',
          input: { name: 'text', phone: 'tel', size: { type: 'integer' }, date: 'date' },
          roles: ['member'],
          steps: {
            checkParty: {
              assert: { $op: 'gt', args: [{ $ref: 'input.size' }, 0] },
              message: 'How many?',
            },
            save: { create: 'bookings', fields: { name: { $ref: 'input.name' } }, as: 'booking' },
            // oxlint-disable-next-line unicorn/no-thenable -- an action step's branch, as the model wrote it.
            maybe: { op: 'if', if: true, then: ['save'] },
          },
          run: ['checkParty', 'maybe'],
        },
      },
    };
    const files = new Map([['app/actions.json', JSON.stringify(actions)]]);
    expect(fixJsonFiles(files, ['app/actions.json'])).toEqual(['app/actions.json']);
    const fixed = JSON.parse(files.get('app/actions.json')!) as typeof actions;
    expect(AppActionsSchema.safeParse(fixed).success).toBe(true);
    expect(fixed.actions.requestTable.steps.save).toEqual({
      op: 'create',
      collection: 'bookings',
      value: { name: { $ref: 'input.name' } },
      as: 'booking',
    });
    expect(fixed.actions.requestTable.input).toEqual({
      name: 'string',
      phone: 'string',
      size: 'number',
      date: 'string',
    });
  });

  it('writes the caller for "$me" and keeps a step read by its name (dev Connections 2026-11-10)', () => {
    // The dating test's like action, as saved: "$me" was stored as text and `back` kept no result, so mutual was
    // always false.
    const actions = {
      version: 1,
      actions: {
        like: {
          input: { target: 'string' },
          roles: ['member'],
          steps: {
            save: {
              op: 'create',
              collection: 'likes',
              value: { fromUserId: '$me', toUserId: { $ref: 'input.target' } },
            },
            back: {
              op: 'query',
              collection: 'likes',
              where: { fromUserId: { $ref: 'input.target' }, toUserId: '$me', liked: true },
            },
            mutual: {
              op: 'set',
              value: { $op: 'gt', args: [{ $ref: 'back.length' }, 0] },
              as: 'mutual',
            },
            input: { op: 'set', value: 1 },
          },
          run: ['save', 'back', 'mutual'],
          result: { $ref: 'mutual' },
        },
      },
    };
    const files = new Map([['app/actions.json', JSON.stringify(actions)]]);
    const notes: string[] = [];
    expect(fixJsonFiles(files, ['app/actions.json'], () => false, notes)).toEqual([
      'app/actions.json',
    ]);
    const fixed = JSON.parse(files.get('app/actions.json')!) as {
      actions: { like: { steps: Record<string, Record<string, unknown>> } };
    };
    const steps = fixed.actions.like.steps;
    expect(steps.save!.value).toEqual({
      fromUserId: { $ref: 'auth.id' },
      toUserId: { $ref: 'input.target' },
    });
    expect((steps.back!.where as Record<string, unknown>).toUserId).toEqual({ $ref: 'auth.id' });
    expect(steps.back!.as).toBe('back');
    // A scope name (input, auth, now, item) is never taken over by a step.
    expect(steps.input!.as).toBeUndefined();
    expect(AppActionsSchema.safeParse(fixed).success).toBe(true);
    expect(notes).toHaveLength(2);
    expect(notes.join('\n')).toContain('{"$ref":"auth.id"}');
    expect(notes.join('\n')).toContain('"as": "<step name>"');
  });

  it('leaves an action that reads its steps through "as" alone', () => {
    const actions = {
      version: 1,
      actions: {
        add: {
          input: { title: 'string' },
          steps: {
            save: {
              op: 'create',
              collection: 'tasks',
              value: { title: { $ref: 'input.title' } },
              as: 'task',
            },
          },
          run: ['save'],
          result: { $ref: 'task' },
        },
      },
    };
    const files = new Map([['app/actions.json', `${JSON.stringify(actions, null, 2)}\n`]]);
    const notes: string[] = [];
    expect(fixJsonFiles(files, ['app/actions.json'], () => false, notes)).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('takes "owner" out of the roles and keeps the default role declared', () => {
    const files = new Map([
      [
        'app/auth.json',
        JSON.stringify({
          version: 1,
          roles: ['owner', 'member'],
          defaultRole: 'owner',
          previewSignIn: 'magic',
        }),
      ],
    ]);
    fixJsonFiles(files, ['app/auth.json']);
    const fixed = JSON.parse(files.get('app/auth.json')!) as unknown;
    expect(fixed).toEqual({ version: 1, roles: ['member'], defaultRole: 'member' });
    expect(AppAuthSchema.safeParse(fixed).success).toBe(true);
  });
});

describe('fixJsonFiles: the third run (BQ9)', () => {
  it('moves actionAccess out of the rules, and drops a record page site.json lists as well as the schema', () => {
    const files = new Map([
      [
        'app/schema.json',
        JSON.stringify({
          version: 1,
          collections: {
            votes: {
              label: 'Votes',
              kind: 'user-data',
              fields: { bookId: { type: 'text' } },
              rules: { list: 'signedIn', actionAccess: { create: ['member'] } },
            },
            products: {
              label: 'Products',
              kind: 'content',
              fields: { name: { type: 'text' } },
              pages: { path: '/shop/:slug', file: 'src/pages/Product.tsx' },
            },
          },
        }),
      ],
      [
        'site.json',
        JSON.stringify({
          pages: [
            { path: '/', file: 'src/pages/Home.tsx', title: 'Home' },
            { path: '/shop/:slug', file: 'src/pages/Product.tsx', title: 'Product' },
          ],
        }),
      ],
    ]);
    expect(fixJsonFiles(files, ['app/schema.json', 'site.json'])).toEqual([
      'app/schema.json',
      'app/auth.json',
      'site.json',
    ]);
    const schema = JSON.parse(files.get('app/schema.json')!) as {
      collections: Record<string, { rules?: object; actionAccess?: object }>;
    };
    expect(schema.collections.votes).toMatchObject({
      rules: { list: 'signedIn' },
      actionAccess: { create: ['member'] },
    });
    expect(schema.collections.votes!.rules).not.toHaveProperty('actionAccess');
    expect(JSON.parse(files.get('site.json')!)).toEqual({
      pages: [{ path: '/', file: 'src/pages/Home.tsx', title: 'Home' }],
    });
  });
});

// BUILDER-ENHANCEMENTS J1 and J7: the dating test (2026-11-09), as the model wrote it.
describe('fixJsonFiles: built-in fields and access presets (J1, J7)', () => {
  it('maps declared createdAt to the built-in and says so, reads matchId as the match id, and types the presets', () => {
    const schema = {
      collections: {
        matches: {
          label: 'Matches',
          access: 'participants:aId,bId',
          fields: {
            aId: { type: 'text' },
            bId: { type: 'text' },
            createdAt: { type: 'datetime' },
          },
        },
        messages: {
          label: 'Messages',
          kind: 'user-data',
          fields: {
            matchId: { type: 'text' },
            text: { type: 'text' },
            createdAt: { type: 'datetime' },
            created_at: { type: 'text' },
          },
          rules: {
            list: "exists('matches', 'matchId', matchId, 'aId', auth.id) || exists('matches', 'matchId', matchId, 'bId', auth.id)",
            create: "signedIn && exists('matches', 'matchId', data.matchId, 'aId', auth.id)",
          },
        },
        notes: { label: 'Notes', rules: 'own', fields: { body: { type: 'text' } } },
      },
    };
    const files = new Map([['app/schema.json', JSON.stringify(schema)]]);
    const notes: string[] = [];
    fixJsonFiles(files, ['app/schema.json'], () => false, notes);
    const fixed = JSON.parse(files.get('app/schema.json')!);
    expect(Object.keys(fixed.collections.messages.fields)).toEqual(['matchId', 'text']);
    expect(fixed.collections.messages.rules.create).toBe(
      "signedIn && exists('matches', 'id', data.matchId, 'aId', auth.id)",
    );
    expect(fixed.collections.matches.kind).toBe('user-data');
    expect(fixed.collections.notes).toMatchObject({ kind: 'user-data', access: 'own' });
    expect(fixed.collections.notes.rules).toBeUndefined();
    expect(AppSchemaSchema.safeParse(fixed).error?.issues ?? []).toEqual([]);
    expect(notes.join('\n')).toContain('"createdAt" taken out of matches, messages');
    expect(notes.join('\n')).toContain("exists('matches', 'matchId', …) means the record's own id");
  });

  it('keeps a field that really is called matchId on the target', () => {
    const rule = "exists('matches', 'matchId', data.matchId)";
    const schema = {
      version: 1,
      collections: {
        matches: { label: 'M', kind: 'user-data', fields: { matchId: { type: 'text' } } },
        messages: {
          label: 'Msgs',
          kind: 'user-data',
          fields: { matchId: { type: 'text' } },
          rules: { create: rule },
        },
      },
    };
    const files = new Map([['app/schema.json', JSON.stringify(schema)]]);
    fixJsonFiles(files, ['app/schema.json']);
    expect(JSON.parse(files.get('app/schema.json')!).collections.messages.rules.create).toBe(rule);
  });
});
