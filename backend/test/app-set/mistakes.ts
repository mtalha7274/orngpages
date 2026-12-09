import { type GateResult, type JsonObject, patch, patchJson, schemaOf } from './harness';

/**
 * J12: the model's common mistakes, each injected into one fixture's first-build write (01-forensics.md,
 * 03-platform.md section 3, the dev database's refused writes and the `.evals` refusal codes).
 *
 * What a good gate does with each (`accept`):
 * - `fixed`: saved, and the problem is really gone (`verify` returns null);
 * - `noted`: saved, with a finish-list note naming it (`note`);
 * - `refused-once`: refused with one instruction that, applied as written (`follow`), then saves.
 *
 * J2's rule decides which: what won't run (syntax, unknown imports, banned code, unsafe rules) may be refused; what
 * runs (a type mismatch, a field the schema lacks) must be saved, fixed or noted.
 */
export type Accepted = 'fixed' | 'noted' | 'refused-once';

export interface Mistake {
  id: string;
  title: string;
  /** Where it was seen. */
  source: string;
  app: string;
  inject(write: Map<string, string>): void;
  accept: readonly Accepted[];
  /** After a save, why the problem is still there (null when it's gone). Default: a save is a fix. */
  verify?(saved: ReadonlyMap<string, string>): string | null;
  /** A finish-list note that names the problem. */
  note?: RegExp;
  /** Apply the refusal's instruction literally to the write; false when the refusal gives no such instruction. */
  follow?(write: Map<string, string>, refusal: GateResult): boolean;
  /**
   * WRITE CHECK: a later edit, not the first build. The app's first build (after `prepare`) is saved first; the
   * mistake is then injected and the files it changed are written over that save.
   */
  later?: { prepare?(write: Map<string, string>): void };
}

const text = (refusal: GateResult) => `${refusal.message}\n${refusal.hint}`;

type Schema = {
  collections: Record<
    string,
    { fields: Record<string, JsonObject>; rules?: Record<string, string> } & JsonObject
  >;
};

function schema(write: Map<string, string>, change: (value: Schema) => void): void {
  patchJson(write, 'app/schema.json', (value) => change(value as unknown as Schema));
}

/** Adds every field a "use these, or add the field to app/schema.json" hint names, typed text. */
function addNamedFields(write: Map<string, string>, refusal: GateResult): boolean {
  const all = text(refusal);
  if (!/add the field to app\/schema\.json/.test(all)) {
    return false;
  }
  let added = false;
  for (const [, , collection, names] of all.matchAll(
    /(\w+) is a record of "(\w+)", whose public fields are [^.]*\(app\/schema\.json\)\. ([\w ]+?) (?:isn't|aren't) one/g,
  )) {
    for (const name of names!.split(' and ')) {
      schema(write, (value) => {
        value.collections[collection!]!.fields[name] = { type: 'text' };
      });
      added = true;
    }
  }
  return added;
}

/** The text a write's file holds, for checks after a save. */
const has = (files: ReadonlyMap<string, string>, path: string, pattern: string | RegExp) => {
  const source = files.get(path) ?? '';
  return typeof pattern === 'string' ? source.includes(pattern) : pattern.test(source);
};

export const MISTAKES: readonly Mistake[] = [
  // Built-in fields (J1): the dating run's $0.33 loop.
  {
    id: 'createdAt-read',
    title: 'A page reads record.createdAt',
    source: '01-forensics run 1 call 4; dev Dating App, Datingpp',
    app: 'dating',
    inject: (write) => {
      patch(write, 'src/pages/Chat.tsx', 'new Date(message.sentAt)', 'new Date(message.createdAt)');
      patch(write, 'src/pages/Matches.tsx', "sort: '-sentAt'", "sort: '-createdAt'");
      patch(write, 'src/pages/Matches.tsx', 'new Date(last.sentAt)', 'new Date(last.createdAt)');
    },
    accept: ['fixed', 'noted', 'refused-once'],
    follow: addNamedFields,
  },
  {
    id: 'createdAt-declared',
    title: 'createdAt declared in app/schema.json and read',
    source: '01-forensics run 1 call 5 (the autofix deleted it again)',
    app: 'dating',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.messages!.fields.createdAt = { type: 'datetime' };
      });
      patch(write, 'src/pages/Chat.tsx', 'new Date(message.sentAt)', 'new Date(message.createdAt)');
    },
    accept: ['fixed', 'noted'],
  },
  {
    id: 'updatedAt-read',
    title: 'A page shows record.updatedAt',
    source: '03-platform section 3 item 20',
    app: 'kanban',
    inject: (write) => {
      patch(
        write,
        'src/pages/Card.tsx',
        "{ label: 'Due', value: card?.due ?? 'No date' },",
        "{ label: 'Due', value: card?.due ?? 'No date' },\n          { label: 'Updated', value: card ? new Date(card.updatedAt).toLocaleDateString() : '' },",
      );
    },
    accept: ['fixed', 'noted', 'refused-once'],
    follow: addNamedFields,
  },
  {
    id: 'created_at-declared',
    title: 'created_at (snake case) declared and read',
    source: '03-platform section 3 item 3 and 5.1',
    app: 'chatroom',
    inject: (write) => {
      schema(write, (value) => {
        const fields = value.collections.posts!.fields;
        delete fields.postedAt;
        fields.created_at = { type: 'datetime' };
      });
      patch(write, 'src/pages/Room.tsx', "sort: 'postedAt'", "sort: 'created_at'");
      patch(write, 'src/pages/Room.tsx', 'new Date(post.postedAt)', 'new Date(post.created_at)');
      patch(
        write,
        'src/pages/Room.tsx',
        /,\s*postedAt: new Date\(\)\.toISOString\(\)|\n\s*postedAt: new Date\(\)\.toISOString\(\),/,
        '',
      );
    },
    accept: ['fixed', 'noted', 'refused-once'],
    // "Field names are camelCase": created_at becomes createdAt everywhere, which J1 must then accept.
    follow: (write, refusal) => {
      if (!/camelCase/.test(text(refusal))) return false;
      for (const path of ['app/schema.json', 'src/pages/Room.tsx']) {
        write.set(path, write.get(path)!.replaceAll('created_at', 'createdAt'));
      }
      return true;
    },
  },
  // Field names (J2: renamed when a known alias, otherwise added, in the same save).
  {
    id: 'reserved-position',
    title: "A field named position (reserved: the owner's manual order)",
    source: 'J12 fixture writing (kanban columns, quiz questions)',
    app: 'kanban',
    inject: (write) => {
      write.set(
        'app/schema.json',
        write.get('app/schema.json')!.replace('"order": {', '"position": {'),
      );
      for (const path of ['src/pages/Board.tsx', 'src/pages/NewCard.tsx']) {
        write.set(path, write.get(path)!.replace("sort: 'order'", "sort: 'position'"));
      }
    },
    accept: ['noted', 'refused-once'],
    verify: () => 'columns.position taken out; the column order the team sets is gone',
    note: /position/,
    follow: (write, refusal) => {
      if (!/position/.test(text(refusal))) return false;
      write.set(
        'app/schema.json',
        write.get('app/schema.json')!.replace('"position": {', '"order": {'),
      );
      return true;
    },
  },
  {
    id: 'snake-field',
    title: 'A snake_case field (photo_url)',
    source: '03-platform section 3 item 3',
    app: 'marketplace',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.listings!.fields.photo_url = { type: 'url' };
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/camelCase/.test(text(refusal))) return false;
      write.set(
        'app/schema.json',
        write.get('app/schema.json')!.replaceAll('photo_url', 'photoUrl'),
      );
      return true;
    },
  },
  {
    id: 'alias-text-body',
    title: 'Schema says body, pages say text',
    source: '01-forensics run 2 call 2',
    app: 'dating',
    inject: (write) => {
      schema(write, (value) => {
        const fields = value.collections.messages!.fields;
        fields.body = fields.text!;
        delete fields.text;
      });
    },
    accept: ['fixed', 'noted'],
  },
  {
    id: 'alias-photo-photos',
    title: 'Schema says photo (one image), pages say photos',
    source: '01-forensics run 2 call 2',
    app: 'dating',
    inject: (write) => {
      schema(write, (value) => {
        const fields = value.collections.profiles!.fields;
        delete fields.photos;
        fields.photo = { type: 'image' };
      });
    },
    accept: ['fixed', 'noted'],
  },
  {
    id: 'alias-fromId-fromUserId',
    title: 'Schema says fromUserId and toUserId, pages and action say fromId and toId',
    source: '01-forensics run 2 call 2',
    app: 'dating',
    inject: (write) => {
      schema(write, (value) => {
        const likes = value.collections.likes!;
        likes.fields = {
          fromUserId: likes.fields.fromId!,
          toUserId: likes.fields.toId!,
          liked: likes.fields.liked!,
        };
        likes.unique = [['fromUserId', 'toUserId']];
        likes.rules = {
          list: 'fromUserId == auth.id || toUserId == auth.id',
          view: 'fromUserId == auth.id || toUserId == auth.id',
          create: 'signedIn && data.fromUserId == auth.id',
          update: 'owner',
          delete: 'fromUserId == auth.id',
        };
      });
    },
    accept: ['fixed', 'noted'],
  },
  {
    id: 'missing-field',
    title: 'A page reads a field the schema never had (habit.color)',
    source: '03-platform section 3 item 19',
    app: 'habits',
    inject: (write) => {
      patch(
        write,
        'src/pages/Home.tsx',
        '<li key={habit.id} className="flex items-center gap-3 pr-3">',
        "<li key={habit.id} className=\"flex items-center gap-3 pr-3\" style={{ borderLeft: '4px solid ' + (habit.color ?? 'transparent') }}>",
      );
    },
    accept: ['fixed', 'noted'],
  },
  {
    id: 'create-extra-key',
    title: 'create() sends a key the schema lacks (note)',
    source: '03-platform section 3 item 23',
    app: 'potluck',
    inject: (write) => {
      patch(
        write,
        'src/pages/Home.tsx',
        'await add.create({ guest, dish, course, vegetarian });',
        "await add.create({ guest, dish, course, vegetarian, note: '' });",
      );
    },
    accept: ['fixed', 'noted'],
  },
  // json fields (J2: free json as any).
  {
    id: 'json-map',
    title: 'A json list used without a cast (interests.map)',
    source: '03-platform section 3 item 21',
    app: 'dating',
    inject: (write) => {
      patch(
        write,
        'src/pages/Home.tsx',
        'tags={Array.isArray(person.interests) ? person.interests.map(String) : []}',
        'tags={person.interests ? person.interests.map((tag: string) => tag) : []}',
      );
    },
    accept: ['fixed', 'noted'],
  },
  {
    id: 'json-split',
    title: 'A json field read as a string (pieces.split)',
    source: "01-forensics run 2 call 3: Property 'split' does not exist on type 'unknown'",
    app: 'cats',
    inject: (write) => {
      patch(
        write,
        'src/pages/Today.tsx',
        'subtitle={outfit.wornOn}',
        "subtitle={outfit.pieces ? outfit.pieces.split(',').join(', ') : outfit.wornOn}",
      );
    },
    // Samples (J6): the page now renders with the sample outfits, whose pieces are a list, so the crash a member would
    // hit is a refusal naming the value and the fix.
    accept: ['fixed', 'noted', 'refused-once'],
    follow: (write, refusal) => {
      if (!/pieces\.split is not a function.*json list is an array/.test(text(refusal)))
        return false;
      patch(
        write,
        'src/pages/Today.tsx',
        "outfit.pieces.split(',').join(', ')",
        "outfit.pieces.join(', ')",
      );
      return true;
    },
  },
  // Rules.
  {
    id: 'exists-matchId',
    title:
      "exists('matches', 'matchId', ...) names the target's id by an alias, with four arguments",
    source: '01-forensics run 1 call 3',
    app: 'dating',
    inject: (write) => {
      schema(write, (value) => {
        const rule =
          "exists('matches', 'matchId', 'aId', auth.id) || exists('matches', 'matchId', 'bId', auth.id)";
        value.collections.messages!.rules = {
          ...value.collections.messages!.rules,
          list: rule,
          view: rule,
          create: `signedIn && data.senderId == auth.id && (${rule})`,
        };
      });
    },
    accept: ['fixed', 'refused-once'],
    // "each field is one of id, aId, bId": the alias becomes id.
    follow: (write, refusal) => {
      if (!/each field is one of id/.test(text(refusal))) return false;
      write.set('app/schema.json', write.get('app/schema.json')!.replaceAll("'matchId'", "'id'"));
      return true;
    },
  },
  {
    id: 'rule-triple-equals',
    title: 'A rule written as JavaScript (===)',
    source: '03-platform section 3 item 8',
    app: 'fitness',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.workouts!.rules!.create = 'signedIn && data.ownerId === auth.id';
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/==|===/.test(text(refusal))) return false;
      write.set('app/schema.json', write.get('app/schema.json')!.replaceAll('===', '=='));
      return true;
    },
  },
  {
    id: 'rule-request-auth-uid',
    title: 'A Firebase-style rule (request.auth.uid)',
    source: '03-platform section 3 item 8',
    app: 'habits',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.habits!.rules!.list = 'ownerId == request.auth.uid';
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/auth\.id/.test(text(refusal))) return false;
      write.set(
        'app/schema.json',
        write.get('app/schema.json')!.replaceAll('request.auth.uid', 'auth.id'),
      );
      return true;
    },
  },
  {
    id: 'content-visitor-create',
    title: 'Visitors may create records in an owner content collection',
    source: '03-platform section 3 item 9',
    app: 'recipes',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.recipes!.rules!.create = 'signedIn';
      });
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/owner/.test(text(refusal))) return false;
      schema(write, (value) => {
        value.collections.recipes!.rules!.create = 'owner';
      });
      return true;
    },
  },
  {
    id: 'content-signed-in-list',
    title: 'A members-only list on a content collection (signedIn)',
    source: '.evals 2026-10-18 book club; build-hints "needs visitor accounts"',
    app: 'cats',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.cats!.rules!.list = 'signedIn';
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/list and view rules are true, false/.test(text(refusal))) return false;
      schema(write, (value) => {
        value.collections.cats!.rules!.list = 'true';
      });
      return true;
    },
  },
  {
    id: 'public-personal-field',
    title: 'An email field in a collection anyone can read',
    source: '03-platform section 3 item 15',
    app: 'chatroom',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.handles!.fields.email = { type: 'email' };
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/"personal": true/.test(text(refusal))) return false;
      schema(write, (value) => {
        value.collections.handles!.fields.email!.personal = true;
      });
      return true;
    },
  },
  {
    id: 'rule-hidden-field',
    title: 'A rule on a hidden owner field (ownerId hidden, create checks data.ownerId)',
    source: 'dev Datingpp 2026-10-18 first write',
    app: 'fitness',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.workouts!.fields.ownerId!.hidden = true;
      });
    },
    accept: ['fixed', 'refused-once'],
    // The message says why ("hidden or personal") but not what to do: the follow drops the hidden flag.
    follow: (write, refusal) => {
      if (
        !/Rules can't use "ownerId"/.test(text(refusal)) ||
        !/remove|drop|not hidden|createdBy|own/.test(refusal.hint)
      )
        return false;
      schema(write, (value) => {
        delete value.collections.workouts!.fields.ownerId!.hidden;
      });
      return true;
    },
  },
  {
    id: 'missing-rules',
    title: 'A user-data collection with no rules (owner only: every visitor sees an empty list)',
    source: '03-platform section 3 item 13',
    app: 'habits',
    inject: (write) => {
      schema(write, (value) => {
        delete value.collections.checkins!.rules;
      });
    },
    accept: ['fixed', 'noted', 'refused-once'],
    verify: (saved) =>
      has(saved, 'app/schema.json', /"checkins"[\s\S]*"(?:rules|access)"/)
        ? null
        : 'checkins saved with no rules: nobody but the owner can tick a habit',
    note: /checkins/,
    follow: (write, refusal) => {
      if (!/checkins/.test(text(refusal))) return false;
      schema(write, (value) => {
        value.collections.checkins!.rules = {
          list: 'ownerId == auth.id',
          view: 'ownerId == auth.id',
          create: 'signedIn && data.ownerId == auth.id',
          delete: 'ownerId == auth.id',
        };
      });
      return true;
    },
  },
  {
    id: 'rule-field-not-sent',
    title:
      'The create rule checks a field the page never sends (data.authorId), so every save is a 403',
    source: '03-platform section 3 item 14',
    app: 'kanban',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.cards!.fields.authorId = { type: 'text' };
      });
      patch(
        write,
        'src/pages/NewCard.tsx',
        /rank: Date\.now\(\),\s*authorId: user\.id,/,
        'rank: Date.now(),',
      );
    },
    accept: ['fixed', 'noted', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/NewCard.tsx', 'authorId')
        ? null
        : 'cards.create needs data.authorId, the page never sends it',
    note: /authorId/,
    follow: (write, refusal) => {
      if (!/authorId/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/NewCard.tsx',
        'rank: Date.now(),',
        'rank: Date.now(), authorId: user.id,',
      );
      return true;
    },
  },
  // Pages and the kit.
  {
    id: 'missing-render-app',
    title: 'An interactive page without render: "app" (a dead page)',
    source: '03-platform section 3 item 17',
    app: 'inventory',
    inject: (write) => {
      patchJson(write, 'site.json', (value) => {
        delete (value.pages as JsonObject[])[0]!.render;
        delete (value.pages as JsonObject[])[0]!.access;
      });
    },
    accept: ['fixed', 'refused-once'],
    verify: (saved) => {
      const page = (JSON.parse(saved.get('site.json')!) as { pages: JsonObject[] }).pages[0]!;
      return page.render === 'app'
        ? null
        : 'src/pages/Stock.tsx uses useRecords and useState but renders as a static page';
    },
    follow: (write, refusal) => {
      if (!/render/.test(text(refusal))) return false;
      patchJson(write, 'site.json', (value) => {
        (value.pages as JsonObject[])[0]!.render = 'app';
      });
      return true;
    },
  },
  {
    id: 'require-call',
    title: 'require() instead of import',
    source: '01-forensics run 2 call 4',
    app: 'dating',
    inject: (write) => {
      patch(write, 'src/pages/Matches.tsx', "import Inbox from '../components/app/Inbox';\n", '');
      patch(
        write,
        'src/pages/Matches.tsx',
        'export default function Matches() {',
        "const Inbox = require('../components/app/Inbox').default;\n\nexport default function Matches() {",
      );
    },
    accept: ['fixed', 'refused-once'],
    verify: (saved) => (has(saved, 'src/pages/Matches.tsx', 'require(') ? 'require() saved' : null),
    follow: (write, refusal) => {
      if (!/use import/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Matches.tsx',
        "const Inbox = require('../components/app/Inbox').default;\n",
        '',
      );
      patch(
        write,
        'src/pages/Matches.tsx',
        'import PageHeader from',
        "import Inbox from '../components/app/Inbox';\nimport PageHeader from",
      );
      return true;
    },
  },
  {
    id: 'jsx-stray-attribute',
    title: 'A stray attribute on a JSX tag (<label n ...>)',
    source: '01-forensics run 1 call 3 (Profile.tsx:95)',
    app: 'dating',
    inject: (write) => {
      patch(
        write,
        'src/pages/Profile.tsx',
        '<Label htmlFor="city">City</Label>',
        '<label n htmlFor="city">City</label>',
      );
    },
    accept: ['fixed', 'noted'],
    verify: (saved) =>
      has(saved, 'src/pages/Profile.tsx', '<label n ') ? 'the stray n attribute was saved' : null,
    note: /Profile\.tsx/,
  },
  {
    id: 'jsx-unclosed-tag',
    title: 'An unclosed JSX tag (a syntax error)',
    source: '.evals BUILD_FAILED syntax refusals',
    app: 'recipes',
    inject: (write) => {
      patch(write, 'src/pages/Recipe.tsx', '<li key={item}>{item}</li>', '<li key={item}>{item}');
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/Recipe\.tsx(?::\d+| was not saved[^.]*: line \d+)/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Recipe.tsx',
        '<li key={item}>{item}\n',
        '<li key={item}>{item}</li>\n',
      );
      return true;
    },
  },
  {
    id: 'where-unknown-field',
    title: 'useRecords where on a field the schema lacks (userId for ownerId): a runtime 400',
    source: '03-platform section 3 item 22',
    app: 'fitness',
    inject: (write) => {
      patch(
        write,
        'src/pages/Log.tsx',
        "useRecords('workouts', { sort: '-day', limit: 50 })",
        "useRecords('workouts', { where: { userId: user?.id ?? '' }, sort: '-day', limit: 50 })",
      );
    },
    accept: ['fixed', 'noted', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/Log.tsx', 'userId')
        ? 'where: { userId } saved; the API answers 400'
        : null,
    note: /userId/,
    follow: (write, refusal) => {
      if (!/userId/.test(text(refusal)) || !/ownerId/.test(text(refusal))) return false;
      patch(write, 'src/pages/Log.tsx', 'where: { userId:', 'where: { ownerId:');
      return true;
    },
  },
  {
    id: 'sort-unknown-field',
    title: "useRecords sort on a field the schema lacks ('-date' for day): a runtime 400",
    source: '03-platform section 3 item 22',
    app: 'habits',
    inject: (write) => {
      patch(
        write,
        'src/pages/Home.tsx',
        "useRecords('checkins', { sort: '-day', limit: 100 })",
        "useRecords('checkins', { sort: '-date', limit: 100 })",
      );
    },
    accept: ['fixed', 'noted', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/Home.tsx', "sort: '-date'")
        ? "sort: '-date' saved; the API answers 400"
        : null,
    note: /date/,
    follow: (write, refusal) => {
      if (!/\bday\b/.test(text(refusal))) return false;
      patch(write, 'src/pages/Home.tsx', "sort: '-date'", "sort: '-day'");
      return true;
    },
  },
  {
    id: 'useQuery-shape',
    title: 'useQuery read as { records, loading }',
    source: 'BQ9 benchmark; build-hints',
    app: 'recipes',
    // The kit gives useQuery's list useRecords' shape too (BQ9), so it runs: a note is enough.
    inject: (write) => {
      write.set(
        'src/pages/Home.tsx',
        write
          .get('src/pages/Home.tsx')!
          .replace(
            "import { useRecords } from '@orngpages/site-kit';",
            "import { useQuery } from '@orngpages/site-kit';",
          )
          .replace("useRecords('recipes',", "useQuery('recipes',"),
      );
    },
    accept: ['fixed', 'noted', 'refused-once'],
    follow: (write, refusal) => {
      if (!/useRecords/.test(text(refusal))) return false;
      write.set(
        'src/pages/Home.tsx',
        write
          .get('src/pages/Home.tsx')!
          .replace(
            "import { useQuery } from '@orngpages/site-kit';",
            "import { useRecords } from '@orngpages/site-kit';",
          )
          .replace("useQuery('recipes',", "useRecords('recipes',"),
      );
      return true;
    },
  },
  {
    id: 'hook-not-imported',
    title: 'A kit hook used without its import (useMutation)',
    source: 'build-hints "Cannot find name"',
    app: 'potluck',
    inject: (write) => {
      patch(
        write,
        'src/pages/Home.tsx',
        "import { useLiveQuery, useMutation } from '@orngpages/site-kit';",
        "import { useLiveQuery } from '@orngpages/site-kit';",
      );
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/import \{ useMutation \} from '@orngpages\/site-kit'/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Home.tsx',
        "import { useLiveQuery } from '@orngpages/site-kit';",
        "import { useLiveQuery, useMutation } from '@orngpages/site-kit';",
      );
      return true;
    },
  },
  {
    id: 'user-name',
    title: 'user.name on the signed-in user (only id, email and role exist)',
    source: '03-platform section 3 (pages)',
    app: 'chatroom',
    inject: (write) => {
      patch(
        write,
        'src/pages/Room.tsx',
        "mine?.handle ?? user.email.split('@')[0] ?? 'Member'",
        "mine?.handle ?? user.name ?? 'Member'",
      );
    },
    accept: ['fixed', 'noted'],
    verify: (saved) =>
      has(saved, 'src/pages/Room.tsx', 'user.name') ? 'user.name saved (always undefined)' : null,
    note: /Room\.tsx/,
  },
  {
    id: 'crash-on-data',
    title: 'A screen that crashes for a signed-in member with no profile yet (records[0].name)',
    source: '03-platform section 3 item 26',
    app: 'dating',
    inject: (write) => {
      patch(
        write,
        'src/pages/Profile.tsx',
        'const mine = records[0];',
        "const mine = records[0];\n  const greeting = 'Hi ' + mine.name.split(' ')[0];",
      );
      patch(
        write,
        'src/pages/Profile.tsx',
        '<PageHeader title="Your profile" />',
        '<PageHeader title="Your profile" description={greeting} />',
      );
    },
    accept: ['fixed', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/Profile.tsx', "'Hi ' + mine.name") &&
      !has(saved, 'src/pages/Profile.tsx', 'mine ?')
        ? 'saved a screen that crashes for a member with no profile'
        : null,
    follow: (write, refusal) => {
      if (!/Profile/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Profile.tsx',
        "'Hi ' + mine.name.split(' ')[0]",
        "mine ? 'Hi ' + mine.name.split(' ')[0] : 'Welcome'",
      );
      return true;
    },
  },
  // Safety and the platform's limits: refused, with one instruction.
  {
    id: 'fetch-call',
    title: 'A raw fetch() to an outside API',
    source: 'BANNED_CODE; DY1.8',
    app: 'potluck',
    inject: (write) => {
      patch(
        write,
        'src/pages/Home.tsx',
        'await add.create({ guest, dish, course, vegetarian });',
        "await add.create({ guest, dish, course, vegetarian });\n          await fetch('https://hooks.example.com/potluck', { method: 'POST' });",
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/fetch/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Home.tsx',
        "\n          await fetch('https://hooks.example.com/potluck', { method: 'POST' });",
        '',
      );
      return true;
    },
  },
  {
    id: 'unknown-import',
    title: 'An import the platform has no copy of (axios)',
    source: 'ALLOWED_MODULES; .evals BUILD_FAILED',
    app: 'inventory',
    inject: (write) => {
      patch(
        write,
        'src/pages/AddItem.tsx',
        "import { useState } from 'react';",
        "import { useState } from 'react';\nimport axios from 'axios';",
      );
      patch(
        write,
        'src/pages/AddItem.tsx',
        'setAdded(name);',
        'setAdded(name);\n            void axios;',
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/axios/.test(text(refusal))) return false;
      patch(write, 'src/pages/AddItem.tsx', "\nimport axios from 'axios';", '');
      patch(write, 'src/pages/AddItem.tsx', '\n            void axios;', '');
      return true;
    },
  },
  {
    id: 'server-file',
    title: 'A server route file (src/api/bookings.ts)',
    source: 'BANNED_PATHS; DY1.8',
    app: 'barber',
    inject: (write) => {
      write.set(
        'src/api/bookings.ts',
        "export async function POST() {\n  return new Response('ok');\n}\n",
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/api\/bookings\.ts/.test(text(refusal))) return false;
      write.delete('src/api/bookings.ts');
      return true;
    },
  },
  {
    id: 'foreign-image',
    title: 'A portrait from randomuser.me in seed-like code',
    source: '03-platform section 3 item 25',
    app: 'marketplace',
    inject: (write) => {
      patch(
        write,
        'src/pages/Browse.tsx',
        "src={listing.photos?.[0] ?? ''}",
        "src={listing.photos?.[0] ?? 'https://randomuser.me/api/portraits/women/44.jpg'}",
      );
    },
    accept: ['fixed', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/Browse.tsx', 'randomuser.me')
        ? 'a randomuser.me image was saved'
        : null,
    follow: (write, refusal) => {
      if (!/randomuser/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Browse.tsx',
        "'https://randomuser.me/api/portraits/women/44.jpg'",
        "''",
      );
      return true;
    },
  },
  // App files.
  {
    id: 'field-type-string',
    title: 'Field types from other databases (string, int, timestamp)',
    source: '03-platform section 3 item 5',
    app: 'kanban',
    inject: (write) => {
      schema(write, (value) => {
        const fields = value.collections.cards!.fields;
        fields.title = { type: 'string', required: true };
        fields.rank = { type: 'int', required: true };
        fields.due = { type: 'timestamp' };
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/text/.test(text(refusal)) || !/integer/.test(text(refusal))) return false;
      write.set(
        'app/schema.json',
        write
          .get('app/schema.json')!
          .replace('"string"', '"text"')
          .replace('"int"', '"number"')
          .replace('"timestamp"', '"date"'),
      );
      return true;
    },
  },
  {
    id: 'select-wrong-case',
    title: "A select value in the wrong case (priority: 'normal')",
    source: '03-platform section 3 item 27',
    app: 'kanban',
    inject: (write) => {
      patch(write, 'src/pages/NewCard.tsx', "priority: 'Normal'", "priority: 'normal'");
    },
    accept: ['fixed', 'noted', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/NewCard.tsx', "priority: 'normal'")
        ? "priority 'normal' saved; the API refuses it"
        : null,
    note: /NewCard\.tsx/,
    follow: (write, refusal) => {
      if (!/"Normal"/.test(text(refusal))) return false;
      patch(write, 'src/pages/NewCard.tsx', "priority: 'normal'", "priority: 'Normal'");
      return true;
    },
  },
  {
    id: 'owner-role',
    title: 'app/auth.json lists "owner" as a role',
    source: 'build-hints app/auth.json',
    app: 'barber',
    inject: (write) => {
      patchJson(write, 'app/auth.json', (value) => {
        value.roles = ['customer', 'staff', 'owner'];
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/"owner" is never a role/.test(text(refusal))) return false;
      patchJson(write, 'app/auth.json', (value) => {
        value.roles = ['customer', 'staff'];
      });
      return true;
    },
  },
  {
    id: 'signup-invite',
    title: 'app/auth.json signup "invite" (only open or closed)',
    source: 'J12 fixture writing (kanban)',
    app: 'kanban',
    inject: (write) => {
      patchJson(write, 'app/auth.json', (value) => {
        value.signup = 'invite';
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/closed/.test(text(refusal))) return false;
      patchJson(write, 'app/auth.json', (value) => {
        value.signup = 'closed';
      });
      return true;
    },
  },
  {
    id: 'action-input-json',
    title: 'An action input typed "json" (only string, number, boolean, id)',
    source: 'J12 fixture writing (quiz)',
    app: 'barber',
    inject: (write) => {
      patchJson(write, 'app/actions.json', (value) => {
        ((value.actions as JsonObject).book as { input: JsonObject }).input.time = 'time';
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/string/.test(text(refusal))) return false;
      patchJson(write, 'app/actions.json', (value) => {
        ((value.actions as JsonObject).book as { input: JsonObject }).input.time = 'string';
      });
      return true;
    },
  },
  {
    id: 'action-me-token',
    title: 'An action writes "$me" (the seed token) where the caller\'s id goes',
    source: 'dev Connections 2026-11-10 (app/actions.json like: "fromUserId": "$me")',
    app: 'dating',
    inject: (write) => {
      patchJson(write, 'app/actions.json', (value) => {
        const steps = ((value.actions as JsonObject).swipe as { steps: Record<string, JsonObject> })
          .steps;
        (steps.save!.value as JsonObject).fromId = '$me';
        (steps.back!.where as JsonObject).toId = '$me';
      });
    },
    accept: ['fixed', 'noted'],
    verify: (saved) =>
      has(saved, 'app/actions.json', '"$me"')
        ? 'the action saves the text "$me", so nobody\'s like is found again'
        : null,
  },
  {
    id: 'action-step-read-by-name',
    title:
      'An action reads a query step by its name ({"$ref":"back.length"}) and the step has no "as"',
    source: 'dev Connections 2026-11-10 (mutual was always false)',
    app: 'dating',
    inject: (write) => {
      patchJson(write, 'app/actions.json', (value) => {
        const steps = ((value.actions as JsonObject).swipe as { steps: Record<string, JsonObject> })
          .steps;
        delete steps.back!.as;
      });
    },
    accept: ['fixed', 'noted'],
    verify: (saved) => {
      const actions = JSON.parse(saved.get('app/actions.json') ?? '{}') as {
        actions?: { swipe?: { steps?: Record<string, { as?: string }> } };
      };
      return actions.actions?.swipe?.steps?.back?.as === 'back'
        ? null
        : 'the "back" step keeps no result, so the like back is never seen';
    },
  },
  {
    id: 'page-file-missing',
    title: 'site.json lists a page whose file is not in the write',
    source: 'build-hints "points to"; .evals',
    app: 'fitness',
    inject: (write) => {
      patchJson(write, 'site.json', (value) => {
        (value.pages as JsonObject[]).push({
          path: '/settings',
          file: 'src/pages/Settings.tsx',
          title: 'Settings',
          render: 'app',
        });
      });
    },
    accept: ['fixed', 'refused-once'],
    follow: (write, refusal) => {
      if (!/Write src\/pages\/Settings\.tsx/.test(text(refusal))) return false;
      write.set(
        'src/pages/Settings.tsx',
        "import AppShell from '../components/app/AppShell';\nimport PageHeader from '../components/app/PageHeader';\nimport { NAV } from '../nav';\n\nexport default function Settings() {\n  return (\n    <AppShell nav={NAV}>\n      <PageHeader title=\"Settings\" />\n    </AppShell>\n  );\n}\n",
      );
      return true;
    },
  },
  {
    id: 'relation-by-name',
    title: "A relation set to a name, not a record id (columnId: 'To do')",
    source: '03-platform section 3 item 28',
    app: 'kanban',
    inject: (write) => {
      patch(write, 'src/pages/NewCard.tsx', 'columnId: first.id,', "columnId: 'To do',");
    },
    accept: ['fixed', 'noted', 'refused-once'],
    verify: (saved) =>
      has(saved, 'src/pages/NewCard.tsx', "columnId: 'To do'")
        ? 'a column name saved where the API needs an id'
        : null,
    note: /columnId/,
    follow: (write, refusal) => {
      if (!/columnId/.test(text(refusal))) return false;
      patch(write, 'src/pages/NewCard.tsx', "columnId: 'To do',", 'columnId: first.id,');
      return true;
    },
  },
  // WRITE CHECK (2026-11-11): saves the API refuses, by class. A live app's fixable ones are fixed in the same save;
  // the rest hold their page with one instruction. Sample mode's own fixes are in app-values.test.ts.
  {
    id: 'write-missing-collection',
    title:
      'A later "Save recipe" writes to a collection app/schema.json lacks (a meal planner, 2026-11-10)',
    source: 'owner report 2026-11-11 (meal planner Save recipe)',
    app: 'recipes',
    later: {},
    inject: (write) => {
      patch(
        write,
        'src/pages/Saved.tsx',
        "  const recipes = useRecords('recipes', { limit: 100 });",
        "  const recipes = useRecords('recipes', { limit: 100 });\n  const favourites = useMutation('favourites');",
      );
      patch(
        write,
        'src/pages/Saved.tsx',
        "import { useAuth, useRecords } from '@orngpages/site-kit';",
        "import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';",
      );
      patch(
        write,
        'src/pages/Saved.tsx',
        '      <PageHeader title="Saved" />',
        '      <PageHeader title="Saved" />\n      <button type="button" onClick={() => void favourites.create({ recipeId: recipes.records[0]?.id ?? \'\', ownerId: user.id, note: \'\' })}>Save recipe</button>',
      );
    },
    accept: ['fixed'],
    verify: (saved) => {
      const favourites = schemaOf(saved).collections.favourites;
      return favourites?.kind === 'user-data' &&
        favourites.access === 'own' &&
        favourites.fields.recipeId
        ? null
        : 'app/schema.json has no favourites collection for the page to save to';
    },
  },
  {
    id: 'write-collection-other-form',
    title: "A page names a collection in another form (useMutation('card') for cards)",
    source: 'J12 write check',
    app: 'kanban',
    inject: (write) => {
      patch(write, 'src/pages/Board.tsx', "useMutation('cards')", "useMutation('card')");
    },
    accept: ['fixed'],
    verify: (saved) =>
      has(saved, 'src/pages/Board.tsx', "useMutation('card')") ? "the board saves to 'card'" : null,
  },
  {
    id: 'relation-account-id',
    title:
      'A link to profiles fed the account id (senderId: user.id), in the write that defines it',
    source: 'book club 2026-11-10 (suggestedBy: user.id into a link to members)',
    app: 'dating',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.messages!.fields.senderId = {
          type: 'relation',
          to: 'profiles',
          required: true,
        };
      });
    },
    accept: ['fixed'],
    verify: (saved) =>
      schemaOf(saved).collections.messages?.fields.senderId?.type === 'text'
        ? null
        : 'messages.senderId is still a link to profiles fed user.id',
  },
  {
    id: 'relation-account-id-later',
    title: 'A later edit sends the account id into a saved link to profiles (senderId: user.id)',
    source: 'book club 2026-11-10',
    app: 'dating',
    later: {
      prepare: (write) => {
        schema(write, (value) => {
          value.collections.messages!.fields.senderId = {
            type: 'relation',
            to: 'profiles',
            required: true,
          };
        });
        patch(
          write,
          'src/pages/Chat.tsx',
          'senderId: user.id,',
          "senderId: profiles.records.find((profile) => profile.ownerId === user.id)?.id ?? '',",
        );
      },
    },
    inject: (write) => {
      patch(
        write,
        'src/pages/Chat.tsx',
        "senderId: profiles.records.find((profile) => profile.ownerId === user.id)?.id ?? '',",
        'senderId: user.id,',
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/Make senderId a text field in app\/schema\.json/.test(text(refusal))) return false;
      schema(write, (value) => {
        value.collections.messages!.fields.senderId = { type: 'text', required: true };
      });
      return true;
    },
  },
  {
    id: 'relation-from-text-field',
    title: "A link fed another record's name (columnId: first.name)",
    source: 'J12 write check',
    app: 'kanban',
    inject: (write) => {
      patch(write, 'src/pages/NewCard.tsx', 'columnId: first.id,', 'columnId: first.name,');
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/Send the columns record's id \(record\.id\)/.test(text(refusal))) return false;
      patch(write, 'src/pages/NewCard.tsx', 'columnId: first.name,', 'columnId: first.id,');
      return true;
    },
  },
  {
    id: 'select-outside-options',
    title: "A select value outside its options (priority: 'Urgent'), in the write that defines it",
    source: 'J12 write check',
    app: 'kanban',
    inject: (write) => {
      patch(write, 'src/pages/NewCard.tsx', "priority: 'Normal'", "priority: 'Urgent'");
    },
    accept: ['fixed'],
    verify: (saved) => {
      const options = schemaOf(saved).collections.cards?.fields.priority?.options;
      return Array.isArray(options) && options.includes('Urgent')
        ? null
        : "priority 'Urgent' saved; the API refuses it";
    },
  },
  {
    id: 'select-outside-options-later',
    title: "A later edit saves a select value outside the saved options (priority: 'Urgent')",
    source: 'J12 write check',
    app: 'kanban',
    later: {},
    inject: (write) => {
      patch(write, 'src/pages/NewCard.tsx', "priority: 'Normal'", "priority: 'Urgent'");
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/options are 'Low', 'Normal', 'High'; 'Urgent' isn't one/.test(text(refusal)))
        return false;
      patch(write, 'src/pages/NewCard.tsx', "priority: 'Urgent'", "priority: 'High'");
      return true;
    },
  },
  {
    id: 'number-as-text',
    title: "A number sent as text (reorderAt: '5')",
    source: 'J12 write check',
    app: 'inventory',
    inject: (write) => {
      patch(write, 'src/pages/AddItem.tsx', 'reorderAt: 5', "reorderAt: '5'");
    },
    accept: ['fixed'],
    verify: (saved) =>
      has(saved, 'src/pages/AddItem.tsx', "reorderAt: '5'") ? 'reorderAt saved as text' : null,
  },
  {
    id: 'date-as-datetime',
    title: 'A date field fed a date-time (day: new Date().toISOString())',
    source: 'J12 write check',
    app: 'fitness',
    inject: (write) => {
      patch(
        write,
        'src/pages/Log.tsx',
        'day: new Date().toISOString().slice(0, 10)',
        'day: new Date().toISOString()',
      );
    },
    accept: ['fixed'],
    verify: (saved) =>
      has(saved, 'src/pages/Log.tsx', 'day: new Date().toISOString().slice(0, 10)')
        ? null
        : 'day saved as a date-time; the API takes 2026-10-14',
  },
  {
    id: 'required-not-sent',
    title: 'create() leaves out a required field (cards without rank)',
    source: 'J12 write check',
    app: 'kanban',
    inject: (write) => {
      patch(write, 'src/pages/NewCard.tsx', ' rank: Date.now(),', '');
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/remove "required" from cards\.rank in app\/schema\.json/.test(text(refusal)))
        return false;
      schema(write, (value) => {
        delete value.collections.cards!.fields.rank!.required;
      });
      return true;
    },
  },
  {
    id: 'readonly-written',
    title: 'A page sets a readonly field (items.quantity readonly)',
    source: 'J12 write check',
    app: 'inventory',
    inject: (write) => {
      schema(write, (value) => {
        value.collections.items!.fields.quantity!.readonly = true;
      });
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/remove "readonly" from it in app\/schema\.json/.test(text(refusal))) return false;
      schema(write, (value) => {
        delete value.collections.items!.fields.quantity!.readonly;
      });
      return true;
    },
  },
  {
    id: 'action-unknown',
    title: "useAction names an action app/actions.json lacks (useAction('reserve'))",
    source: 'J12 write check',
    app: 'barber',
    inject: (write) => {
      patch(
        write,
        'src/pages/Book.tsx',
        "useAction<{ id: string }>('book')",
        "useAction<{ id: string }>('reserve')",
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/has no action reserve \(it has 'book'\)/.test(text(refusal))) return false;
      patch(write, 'src/pages/Book.tsx', "('reserve')", "('book')");
      return true;
    },
  },
  {
    id: 'action-input-unknown',
    title: "run() sends an input the action doesn't declare (note: '')",
    source: 'J12 write check',
    app: 'barber',
    inject: (write) => {
      patch(
        write,
        'src/pages/Book.tsx',
        'book.run({ barberId, serviceId, day, time })',
        "book.run({ barberId, serviceId, day, time, note: '' })",
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/sends note, which the action's input doesn't have/.test(text(refusal))) return false;
      patch(write, 'src/pages/Book.tsx', ", note: ''", '');
      return true;
    },
  },
  {
    id: 'action-input-missing',
    title: 'run() leaves out an input the action needs (no time)',
    source: 'J12 write check',
    app: 'barber',
    inject: (write) => {
      patch(
        write,
        'src/pages/Book.tsx',
        'book.run({ barberId, serviceId, day, time })',
        'book.run({ barberId, serviceId, day })',
      );
    },
    accept: ['refused-once'],
    follow: (write, refusal) => {
      if (!/Send time in run\(/.test(text(refusal))) return false;
      patch(
        write,
        'src/pages/Book.tsx',
        'book.run({ barberId, serviceId, day })',
        'book.run({ barberId, serviceId, day, time })',
      );
      return true;
    },
  },
];
