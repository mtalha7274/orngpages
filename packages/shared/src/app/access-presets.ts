import { z } from 'zod';
import { isPrivateField } from './fields';
import type { RuleOperation } from './rules/check';
import { parseRule, type RuleExpr } from './rules/parse';
import type { AppCollection, AppSchema } from './schema';

/**
 * BUILDER-ENHANCEMENTS J7 (build review 2026-11-09): who may read and write a collection, said in one word in
 * `app/schema.json` (`"access": "members"`) and turned into rules by code. Under retries the model loosened its own
 * hand-written rules (anyone could create a match or post into any chat); a preset can't be loosened by accident.
 * Hand-written `rules` stay the escape hatch and win, operation by operation, over the preset.
 *
 * - `public`: anyone reads. Visitors who signed in add records and change their own (`content`: only the owner writes).
 * - `members`: signed-in visitors read; they add records and change their own.
 * - `own`: each visitor reads and changes only the records they added.
 * - `participants:aId,bId`: only the people named in those fields read and change a record; nobody adds one for others
 *   or changes who is in it, and one with `createdBy` among them (a like) or in a thread (a message) is changed only by
 *   whoever wrote it. A field is `createdBy`, a text field holding a visitor's user id (`user.id`), a relation (the linked
 *   record was added by the visitor, like a profile), or names a collection with participants of its own
 *   (`participants:matchId` on messages: the two people in the match).
 * - `owner`: only the site's owner (the default when there are no rules).
 *
 * `{ "read": …, "write": … }` sets the two sides apart; `write` is `owner`, `members` (any signed-in visitor changes
 * any record: a shared board), `own` or `participants:…`.
 *
 * K3: when an action holds a collection's create grant (`actionAccess.create`), the preset's direct create is off:
 * records are added only through that action (a match only by the like that finds a like back).
 */

const PRESET_TEXT = z.string().trim().min(1).max(200);
export const AppAccessSchema = z.union([
  PRESET_TEXT,
  z.object({ read: PRESET_TEXT.optional(), write: PRESET_TEXT.optional() }).strict(),
]);
export type AppAccess = z.infer<typeof AppAccessSchema>;

type Simple = 'public' | 'members' | 'own' | 'owner';
type Preset = { kind: Simple } | { kind: 'participants'; fields: string[] };

/** The words models reach for, mapped to the preset they mean. */
const WORDS: Record<string, Simple> = {
  public: 'public',
  anyone: 'public',
  everyone: 'public',
  members: 'members',
  member: 'members',
  signedin: 'members',
  'signed-in': 'members',
  authenticated: 'members',
  own: 'own',
  mine: 'own',
  owner: 'owner',
  'owner-only': 'owner',
};
const FIELD_RE = /^[a-z][a-zA-Z0-9]{0,39}$/;
const MAX_PARTICIPANTS = 3;
const PRESET_LIST = 'public, members, own, participants:<field>,<field> or owner';

function parsePreset(text: string): Preset | string {
  const word = WORDS[text.trim().toLowerCase()];
  if (word) return { kind: word };
  const participants = /^(?:participants|between)\s*:\s*(.+)$/i.exec(text.trim());
  if (participants) {
    const fields = participants[1]!.split(',').map((field) => field.trim());
    const bad = fields.find((field) => !FIELD_RE.test(field));
    if (bad !== undefined) return `"${bad}" isn't a field name (participants:aId,bId)`;
    if (fields.length > MAX_PARTICIPANTS)
      return `participants names at most ${MAX_PARTICIPANTS} fields`;
    return { kind: 'participants', fields: [...new Set(fields)] };
  }
  return `"${text}" isn't an access preset: use ${PRESET_LIST}`;
}

/** Who writes when only the reading side is named: on public and members data, each visitor adds records and changes
 * their own (a shared board where anyone edits anything says `"write": "members"`). */
function defaultWrite(read: Preset): Preset {
  return read.kind === 'public' || read.kind === 'members' ? { kind: 'own' } : read;
}

/** The read and write presets of a collection's `access`, or why it can't be read. */
function presetsOf(access: AppAccess): { read: Preset; write: Preset } | string {
  if (typeof access === 'string') {
    const preset = parsePreset(access);
    if (typeof preset === 'string') return preset;
    return { read: preset, write: defaultWrite(preset) };
  }
  const read = parsePreset(access.read ?? 'owner');
  if (typeof read === 'string') return `read: ${read}`;
  if (access.write === undefined) {
    return { read, write: defaultWrite(read) };
  }
  const write = parsePreset(access.write);
  if (typeof write === 'string') return `write: ${write}`;
  // Visitors write only once signed in: a "public" write means each adds and changes their own.
  return { read, write: write.kind === 'public' ? { kind: 'own' } : write };
}

/** One person-check for a participants preset: on the stored record, and on the values being written. */
interface Term {
  stored: string;
  incoming: string;
  /** Through another collection (messages in a match): only the author edits. */
  via: boolean;
}

/** `matches` → `match`, `categories` → `category`, `quote_requests` → `quoteRequest`. */
function singular(name: string): string {
  const one = name.endsWith('ies')
    ? `${name.slice(0, -3)}y`
    : /(?:ch|sh|x|ss|z)es$/.test(name)
      ? name.slice(0, -2)
      : name.endsWith('s')
        ? name.slice(0, -1)
        : name;
  return one.replaceAll(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

/** Whether a field name means "the id of a record of this collection" (`matchId` for `matches`). */
export function isIdFieldOf(collectionName: string, field: string): boolean {
  if (!field.endsWith('Id')) return false;
  const stem = field.slice(0, -2);
  return (
    singular(collectionName) === stem || collectionName.replaceAll('_', '') === stem.toLowerCase()
  );
}

/** The collection a `<collection>Id` field name points at (`matchId` → `matches`), if the schema has one. */
export function collectionForIdField(schema: AppSchema, field: string): string | null {
  return Object.keys(schema.collections).find((name) => isIdFieldOf(name, field)) ?? null;
}

function participantFields(collection: AppCollection | undefined): string[] | null {
  if (collection?.access === undefined) return null;
  const presets = presetsOf(collection.access);
  return typeof presets !== 'string' && presets.read.kind === 'participants'
    ? presets.read.fields
    : null;
}

const hasBuiltInCreatedBy = (collection: AppCollection) => !collection.fields.createdBy;

function participantTerm(
  name: string,
  collection: AppCollection,
  schema: AppSchema | undefined,
): Term | string {
  if (name === 'createdBy' && hasBuiltInCreatedBy(collection)) {
    // The platform sets createdBy on every add, so it's the same check before and after a write.
    return { stored: 'createdBy == auth.id', incoming: 'createdBy == auth.id', via: false };
  }
  const field = collection.fields[name];
  if (!field) {
    return `participants: there is no field "${name}" (fields: ${['createdBy', ...Object.keys(collection.fields)].join(', ')})`;
  }
  if (isPrivateField(field)) {
    return `participants: "${name}" is hidden or personal, and access can't depend on it`;
  }
  const linked = (target: string): Term | string => {
    if (!schema) return 'participants through another collection needs the whole schema';
    const other = schema.collections[target];
    if (!other) return `participants: there is no collection "${target}"`;
    const through = participantFields(other);
    if (!through) {
      // A link to a record the visitor added (a profile): theirs when they created it.
      return {
        stored: `exists('${target}', 'id', ${name}, 'createdBy', auth.id)`,
        incoming: `exists('${target}', 'id', data.${name}, 'createdBy', auth.id)`,
        via: false,
      };
    }
    const people: string[] = [];
    for (const person of through) {
      const spec = other.fields[person];
      if (!(person === 'createdBy' && !spec) && (spec?.type !== 'text' || isPrivateField(spec))) {
        return `participants:${name} goes through ${target}, whose participant "${person}" must be createdBy or a text field holding a user id`;
      }
      people.push(person);
    }
    const check = (value: string) =>
      people
        .map((person) => `exists('${target}', 'id', ${value}, '${person}', auth.id)`)
        .join(' || ');
    return { stored: check(name), incoming: check(`data.${name}`), via: true };
  };
  if (field.type === 'relation') {
    if (field.many) return `participants: "${name}" links to several records; name one per field`;
    return linked(field.to);
  }
  if (field.type === 'text') {
    // `matchId` on messages: a record id of a collection that has participants of its own.
    const target = schema ? collectionForIdField(schema, name) : null;
    const other = target ? schema!.collections[target] : undefined;
    if (target && other !== collection && participantFields(other)) {
      return linked(target);
    }
    return { stored: `${name} == auth.id`, incoming: `data.${name} == auth.id`, via: false };
  }
  return `participants: "${name}" is a ${field.type} field; use createdBy, a text field holding the user id (user.id) or a relation`;
}

/** Alternatives as one operand of `&&`: in parentheses whenever there is an `||` inside (a via term has one). */
const anyOf = (parts: string[]) => {
  const joined = parts.join(' || ');
  return joined.includes(' || ') ? `(${joined})` : joined;
};

function readRule(
  preset: Preset,
  collection: AppCollection,
  schema: AppSchema | undefined,
): string | { error: string } {
  switch (preset.kind) {
    case 'public':
      return 'true';
    case 'members':
      return 'signedIn';
    case 'own':
      return 'createdBy == auth.id';
    case 'owner':
      return 'owner';
    case 'participants': {
      const terms = preset.fields.map((field) => participantTerm(field, collection, schema));
      const error = terms.find((term) => typeof term === 'string');
      if (error !== undefined) return { error };
      return (terms as Term[]).map((term) => term.stored).join(' || ');
    }
    default:
      return unknownPreset(preset);
  }
}

function unknownPreset(preset: never): never {
  throw new Error(`Unknown access preset: ${JSON.stringify(preset)}`);
}

function writeRules(
  preset: Preset,
  collection: AppCollection,
  schema: AppSchema | undefined,
): Record<'create' | 'update' | 'delete', string> | { error: string } {
  switch (preset.kind) {
    case 'owner':
      return { create: 'owner', update: 'owner', delete: 'owner' };
    case 'members':
      return { create: 'signedIn', update: 'signedIn', delete: 'signedIn' };
    case 'public':
    case 'own':
      return {
        create: 'signedIn',
        update: 'createdBy == auth.id',
        delete: 'createdBy == auth.id',
      };
    case 'participants': {
      const results = preset.fields.map((field) => participantTerm(field, collection, schema));
      const error = results.find((term) => typeof term === 'string');
      if (error !== undefined) return { error };
      const terms = results as Term[];
      const stored = anyOf(terms.map((term) => term.stored));
      const incoming = anyOf(terms.map((term) => term.incoming));
      // A record with an author (a like, a message in a match) is changed only by whoever wrote it; the others read it.
      const authored = preset.fields.includes('createdBy') && hasBuiltInCreatedBy(collection);
      const inThread = terms.some((term) => term.via);
      const who = [
        ...(authored || inThread ? ['createdBy == auth.id'] : []),
        ...(authored ? [] : [stored]),
      ];
      // Its people never change: a match can't be handed to someone else, a message can't move to another chat.
      const fixed = preset.fields
        .filter((field) => !(field === 'createdBy' && hasBuiltInCreatedBy(collection)))
        .map((field) => `!changed('${field}')`);
      return {
        // Nobody adds a record for others: the one adding it is one of its people.
        create: `signedIn && ${incoming}`,
        update: [...who, ...fixed].join(' && '),
        delete: who.join(' && '),
      };
    }
    default:
      return unknownPreset(preset);
  }
}

export interface AccessRules {
  /** The rules the preset gives, for every operation (hand-written rules still win over them). */
  rules: Partial<Record<RuleOperation, string>>;
  /** Why the preset can't be used, in words the model fixes in one try. */
  problem: string | null;
}

/**
 * The rules a collection's `access` preset stands for. Without the schema, presets that go through another
 * collection give no rules (owner only), so a caller that has the schema should pass it, or use `resolveAccess`.
 */
export function accessRules(collection: AppCollection, schema?: AppSchema): AccessRules {
  if (collection.access === undefined) return { rules: {}, problem: null };
  const presets = presetsOf(collection.access);
  if (typeof presets === 'string') return { rules: {}, problem: presets };
  if (collection.kind !== 'user-data') {
    const write = typeof collection.access === 'string' ? 'owner' : presets.write.kind;
    if (!['public', 'owner'].includes(presets.read.kind) || write !== 'owner') {
      return {
        rules: {},
        problem: `This access needs "kind": "user-data" (records visitors add). A collection the owner fills is "public" or "owner"`,
      };
    }
  }
  const read = readRule(presets.read, collection, schema);
  if (typeof read !== 'string') return { rules: {}, problem: read.error };
  const writes =
    collection.kind === 'user-data'
      ? writeRules(presets.write, collection, schema)
      : { create: 'owner', update: 'owner', delete: 'owner' };
  if ('error' in writes) return { rules: {}, problem: writes.error };
  // BUILDER-ENHANCEMENTS K3: an action that holds the collection's create grant is the only way in. A match made by
  // the like action must not also be addable directly (anyone could add a match naming anyone they liked or not).
  if ((collection.actionAccess?.create?.length ?? 0) > 0) writes.create = 'owner';
  return { rules: { list: read, view: read, ...writes }, problem: null };
}

const resolved = new WeakMap<AppSchema, AppSchema>();

/**
 * The schema with every collection's `access` turned into its rules (hand-written rules win). For reading only: the
 * runtime, the access tests and the generated types use it; files keep `access` as written.
 */
export function resolveAccess(schema: AppSchema): AppSchema {
  const cached = resolved.get(schema);
  if (cached) return cached;
  const out: AppSchema = {
    ...schema,
    collections: Object.fromEntries(
      Object.entries(schema.collections).map(([name, collection]) => {
        if (collection.access === undefined) return [name, collection];
        const { rules } = accessRules(collection, schema);
        return [name, { ...collection, rules: { ...rules, ...collection.rules } }];
      }),
    ),
  };
  resolved.set(schema, out);
  resolved.set(out, out);
  return out;
}

/** Whether a rule lets through only signed-in visitors (or nobody), so a signed-out visitor never passes it. */
export function needsAccount(expr: RuleExpr): boolean {
  switch (expr.kind) {
    case 'signedIn':
    case 'owner':
    case 'auth':
      return true;
    case 'literal':
      return expr.value !== true;
    case 'compare':
      return [expr.left, expr.right].some((side) => side.kind === 'auth' && side.path.length > 0);
    case 'call':
      return (
        expr.name === 'role' ||
        (expr.name === 'exists' &&
          expr.args.some((arg) => arg.kind === 'auth' && arg.path.length > 0))
      );
    case 'and':
      return needsAccount(expr.left) || needsAccount(expr.right);
    case 'or':
      return needsAccount(expr.left) && needsAccount(expr.right);
    default:
      return false;
  }
}

/**
 * BUILDER-ENHANCEMENTS J1: whether pages get a record's built-in `createdBy` (the visitor who added it). Only on visitor
 * data that signed-in people alone can read (members, own, participants): a public list never says who wrote what.
 * Pass a collection from `resolveAccess` (or one without `access`).
 */
export function exposesCreatedBy(collection: AppCollection, schema?: AppSchema): boolean {
  if (collection.kind !== 'user-data' || collection.fields.createdBy) return false;
  const preset = accessRules(collection, schema).rules;
  return (['list', 'view'] as const).every((operation) => {
    try {
      return needsAccount(parseRule(collection.rules[operation] ?? preset[operation] ?? 'owner'));
    } catch {
      return true;
    }
  });
}
