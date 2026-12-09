import {
  accessRules,
  APP_DATA_PATH,
  APP_SCHEMA_PATH,
  APP_SEED_PATH,
  type AppAccess,
  AppActionsSchema,
  AppAuthSchema,
  type AppSchema,
  AppSchemaSchema,
  type AppSeed,
  collectionForIdField,
  isSampleMode,
  LIVE_DATA_FILE,
  parseSeed,
  SEED_ME,
  seedPeople,
} from '@repo/shared/app';
import { SITE_MANIFEST_PATH } from '@repo/shared';
import { groupEnd, objectEntries, skipSpace } from './sample-schema';

/**
 * BUILDER-ENHANCEMENTS K3, "Make it real": an app built on sample data (K1/K2) gets saved data, sign-in and access, in
 * ONE code save, so Undo takes it back to sample mode as a whole. Pure: the runner stage (`stages/make-real.ts`) reads
 * the files, calls the model only when `logic` is not empty, and saves what `makeRealEdits` returns.
 *
 * Who sees what is worked out per collection from the sample data and the screens, never one app's names:
 *
 * - The owner's content: anyone reads it, only the owner changes it (`public`).
 * - People's own rows (a profile is a row that names itself): signed-in people read them, each changes their own.
 * - Rows the screens show as "the other person" (`a === user.id ? b : a`, or `a === user.id || b === user.id`), or rows
 *   one person adds naming another (a conversation with a seller) whose sample rows all name the viewer: only the
 *   people named (`participants`). Rows inside such a record (messages in a match): the people of that record.
 * - Rows a screen narrows to the viewer by the field it fills with `user.id`, or sample rows that are all the
 *   viewer's: each person's own (`own`).
 * - The rest is shared: anyone reads it when a page shows it without signing in, else signed-in people; each changes
 *   their own, or anyone signed in when screens change others' rows (a team board).
 *
 * On top: the field a screen fills with `user.id` must be the creator's own id and never changes (nobody adds a like
 * "from" someone else); emails and phone numbers are personal, read only by whoever can read their record privately;
 * pages restricted to a role read (and change) what they show.
 *
 * Screens that decide a write from rows the live rules won't show, or that only the server can check fairly (a like
 * back makes a match, a slot still free makes a booking), are `logic`: the one model call moves that check into an
 * action, and the action alone adds those records (`actionAccess.create`, so the preset's direct create is off).
 */

export const MAKE_REAL_SUMMARY = 'Set up accounts and saved data';
const AUTH_PATH = 'app/auth.json';
const ACTIONS_PATH = 'app/actions.json';

export type ReadAccess = 'public' | 'members' | 'own' | 'participants' | 'owner';
export type WriteAccess = 'owner' | 'members' | 'own' | 'participants';

export interface CollectionDecision {
  collection: string;
  label: string;
  kind: 'content' | 'user-data';
  read: ReadAccess;
  write: WriteAccess;
  /** For `participants`: the fields naming the people (or one field naming the record they share). */
  participants?: string[];
  /** For `participants` through another collection: that collection (messages → matches). */
  via?: string;
  /** The text field a screen fills with the signed-in person's id; only its creator sets it, and it never changes. */
  author: string | null;
  /** Fields marked personal (emails, phone numbers). */
  personal: string[];
  /** Roles whose role-only pages read this collection (staff see every booking). */
  roles: string[];
  /** Whether those role pages change its records. */
  roleWrites: boolean;
  /** Why, in a few words (tests and logs). */
  why: string;
}

export interface LogicProblem {
  /** The screen. */
  file: string;
  /** The collection the screen writes after the check. */
  collection: string;
  method: 'create' | 'update' | 'remove';
  /** The collections the check reads. */
  reads: string[];
  /** Every collection the same handler writes (all of them move into the action together). */
  writes: string[];
  /** The check, as the screen writes it. */
  condition: string;
}

export type MakeRealPlan =
  | {
      ok: true;
      decisions: CollectionDecision[];
      logic: LogicProblem[];
      /** The live schema (no action grants yet). */
      schema: AppSchema;
    }
  | { ok: false; reason: string; nothing?: boolean };

type Json = Record<string, unknown>;
interface FieldJson extends Json {
  type: string;
  personal?: boolean;
  read?: string;
}
interface CollectionJson extends Json {
  label: string;
  kind: string;
  fields: Record<string, FieldJson>;
  rules?: Record<string, string>;
  access?: AppAccess;
  actionAccess?: Partial<Record<'create' | 'update' | 'delete', string[]>>;
}
interface SchemaJson extends Json {
  version: 1;
  collections: Record<string, CollectionJson>;
}

const USER_ID = String.raw`(?:\b(?:user|me|currentUser|viewer|account|auth\.user)\??\.id\b)`;
const USER_ID_RE = new RegExp(USER_ID);
const READ_HOOK_RE =
  /\b(?:(?:const|let)\s+(\w+|\{[^}]*\})\s*=\s*)?use(Records|LiveQuery|Query|Record)\s*(?:<[^>()]*>)?\(\s*(['"`])([a-z][a-z0-9_]*)\3/g;
const MUTATION_RE =
  /\b(?:const|let)\s+(\w+|\{[^}]*\})\s*=\s*useMutation\s*(?:<[^>()]*>)?\(\s*(['"`])([a-z][a-z0-9_]*)\2/g;
const DECLARATION_RE = /\b(?:const|let|var)\s+(\w+)\s*=\s*/g;
const GATE_RE =
  /\bif\s*\(\s*!\s*(?:user|me|currentUser|viewer|auth\.user)\s*\)\s*\{?\s*return\b|\bif\s*\(\s*!\s*(?:user|me|currentUser|viewer)\s*\|\|/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const PHONE_RE = /^\+?[\d\s().-]{7,20}$/;
const PERSONAL_NAME_RE =
  /^(?:email|emailAddress|contactEmail|phone|phoneNumber|mobile|tel|telephone|whatsapp)$/i;
const REF_RE = /^\$([A-Za-z][A-Za-z0-9_-]{0,39})$/;
/** A check over rows, not a lookup of one record by its id. */
const RULE_USE_RE = /\.\s*(?:some|every|includes|has)\s*\(|\.length\b/;

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- callers name the file's shape
function parseJson<T>(text: string | undefined): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** The text of the statement that starts at `from`: up to its `;` at depth 0 (formatted code ends statements so). */
function statementAt(source: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  const end = Math.min(source.length, from + 4000);
  for (let index = from; index < end; index += 1) {
    const ch = source[index]!;
    if (quote) {
      if (ch === '\\') index += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('({['.includes(ch)) depth += 1;
    else if (')}]'.includes(ch)) {
      if (depth === 0) return source.slice(from, index);
      depth -= 1;
    } else if (ch === ';' && depth === 0) return source.slice(from, index);
  }
  return source.slice(from, end);
}

/** The arrow function or `function` body enclosing `at`, as the index of its `{`, or -1. */
function handlerStart(source: string, at: number): number {
  let depth = 0;
  for (let index = at - 1; index >= 0; index -= 1) {
    const ch = source[index]!;
    if (ch === '}') depth += 1;
    else if (ch === '{') {
      if (depth > 0) {
        depth -= 1;
        continue;
      }
      const before = source.slice(Math.max(0, index - 200), index);
      if (/=>\s*$/.test(before) || /\bfunction\s*\w*\s*\([^()]*\)\s*$/.test(before)) return index;
    }
  }
  return -1;
}

/** The text inside `if (…)` conditions in `text`. */
function ifConditions(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/\bif\s*\(/g)) {
    const open = match.index + match[0].length;
    out.push(text.slice(open, groupEnd(text, open)));
  }
  return out;
}

interface FileFacts {
  path: string;
  source: string;
  page: boolean;
  gated: boolean;
  roles: string[];
  /** Collections it reads. */
  reads: Set<string>;
  /** Identifier → the collections its value comes from (hook results and what's computed from them). */
  data: Map<string, Set<string>>;
  /** Identifier → its initializer, for the checks a value went through. */
  inits: Map<string, string>;
  /** Mutation calls. */
  calls: {
    collection: string;
    method: 'create' | 'update' | 'remove';
    index: number;
    values: Map<string, string>;
  }[];
}

function pageAccess(files: ReadonlyMap<string, string>): Map<string, unknown> {
  const manifest = parseJson<{ pages?: { file?: string; access?: unknown }[] }>(
    files.get(SITE_MANIFEST_PATH),
  );
  return new Map((manifest?.pages ?? []).map((page) => [page.file ?? '', page.access]));
}

function fileFacts(path: string, source: string, access: unknown): FileFacts {
  const page = path.startsWith('src/pages/');
  const roles = Array.isArray(access)
    ? access.filter((role): role is string => typeof role === 'string')
    : [];
  const facts: FileFacts = {
    path,
    source,
    page,
    gated: (access !== undefined && access !== 'public') || GATE_RE.test(source),
    roles,
    reads: new Set(),
    data: new Map(),
    inits: new Map(),
    calls: [],
  };
  const bind = (name: string, collection: string) => {
    const set = facts.data.get(name) ?? new Set<string>();
    set.add(collection);
    facts.data.set(name, set);
  };
  for (const match of source.matchAll(READ_HOOK_RE)) {
    const collection = match[4]!;
    facts.reads.add(collection);
    const binding = match[1];
    if (!binding) continue;
    if (binding.startsWith('{')) {
      for (const part of binding.slice(1, -1).split(',')) {
        const [key, alias] = part.split(':').map((name) => name.trim());
        if (key === 'records' || key === 'record' || key === 'data') bind(alias ?? key, collection);
      }
    } else {
      bind(binding, collection);
    }
  }
  // What's computed from the data (`const busy = new Set(taken.records.map(…))`), a few levels deep.
  const declarations: { name: string; init: string }[] = [];
  for (const match of source.matchAll(DECLARATION_RE)) {
    declarations.push({
      name: match[1]!,
      init: statementAt(source, match.index + match[0].length),
    });
  }
  for (let pass = 0; pass < 3; pass += 1) {
    for (const { name, init } of declarations) {
      if (/^use(?:Records|LiveQuery|Query|Record|Mutation|Auth|State)\b/.test(init.trim()))
        continue;
      // A copy: `bind` adds to the map while it's read.
      for (const [known, collections] of Array.from(facts.data)) {
        if (known !== name && new RegExp(`\\b${known}\\b`).test(init)) {
          for (const collection of collections) bind(name, collection);
          facts.inits.set(name, init);
        }
      }
    }
  }
  for (const match of source.matchAll(MUTATION_RE)) {
    const collection = match[3]!;
    const binding = match[1]!;
    const methods = binding.startsWith('{')
      ? binding
          .slice(1, -1)
          .split(',')
          .map((part) => part.split(':').map((name) => name.trim()))
          .filter(([method]) => method === 'create' || method === 'update' || method === 'remove')
          .map(([method, name]) => ({ pattern: name ?? method!, method: method! }))
      : ['create', 'update', 'remove'].map((method) => ({
          pattern: `${binding}.${method}`,
          method,
        }));
    for (const { pattern, method } of methods) {
      const re = new RegExp(`(?:^|[^\\w.])${pattern.replace('.', '\\s*\\.\\s*')}\\s*\\(`, 'g');
      for (const found of source.matchAll(re)) {
        const at = found.index + found[0].length;
        const values = new Map<string, string>();
        let open = skipSpace(source, at);
        if (method === 'update') {
          const comma = source.indexOf(',', open);
          open = comma < 0 ? -1 : skipSpace(source, comma + 1);
        }
        if (method !== 'remove' && open >= 0) {
          for (const entry of objectEntries(source, open)) values.set(entry.key, entry.value);
        }
        facts.calls.push({
          collection,
          method: method as 'create' | 'update' | 'remove',
          index: found.index,
          values,
        });
      }
    }
  }
  return facts;
}

interface CollectionFacts {
  name: string;
  collection: CollectionJson;
  /** Text fields naming people (sample refs to people, filled with `user.id`, or compared with it). */
  people: Set<string>;
  author: string | null;
  /** Fields screens narrow rows to the viewer by (`where`, `.filter`). */
  narrowed: Set<string>;
  /** Field groups screens treat as "the two people" (`a === user.id ? b : a`). */
  pairs: string[][];
  /** A screen adds a row naming someone else in a person field. */
  namesOther: boolean;
  /** Its rows are people (a row names itself: a profile). */
  selfNaming: boolean;
  rows: number;
  /** Every sample row is the viewer's alone. */
  onlyMe: boolean;
  /** Every sample row names the viewer. */
  allNameMe: boolean;
  /** `$me` sits in a field other than the author's. */
  meElsewhere: boolean;
  readers: FileFacts[];
  changedByScreens: boolean;
  createdByScreens: boolean;
}

function refKey(value: unknown): string | null {
  return typeof value === 'string' ? (REF_RE.exec(value)?.[1] ?? null) : null;
}

function collectionFacts(
  schema: SchemaJson,
  seed: AppSeed,
  people: ReadonlySet<string>,
  files: FileFacts[],
): Map<string, CollectionFacts> {
  const out = new Map<string, CollectionFacts>();
  for (const [name, collection] of Object.entries(schema.collections)) {
    const textFields = new Set(
      Object.entries(collection.fields)
        .filter(([, field]) => field.type === 'text')
        .map(([field]) => field),
    );
    const facts: CollectionFacts = {
      name,
      collection,
      people: new Set(),
      author: null,
      narrowed: new Set(),
      pairs: [],
      namesOther: false,
      selfNaming: false,
      rows: 0,
      onlyMe: false,
      allNameMe: true,
      meElsewhere: false,
      readers: files.filter((file) => file.reads.has(name)),
      changedByScreens: false,
      createdByScreens: false,
    };
    const rows = seed[name] ?? [];
    facts.rows = rows.length;
    let seedAuthor: string | null = null;
    let anyPerson = false;
    let onlyMe = rows.length > 0;
    for (const row of rows) {
      const own = typeof row.$key === 'string' ? row.$key : null;
      let namesMe = false;
      for (const [field, value] of Object.entries(row)) {
        const key = refKey(value);
        if (!key || !textFields.has(field) || !(people.has(key) || key === own)) continue;
        facts.people.add(field);
        seedAuthor ??= field;
        anyPerson = true;
        if (key === own) facts.selfNaming = true;
        if (key === SEED_ME) namesMe = true;
        else onlyMe = false;
      }
      if (!namesMe) facts.allNameMe = false;
    }
    facts.onlyMe = onlyMe && anyPerson;
    for (const file of files) {
      for (const call of file.calls) {
        if (call.collection !== name) continue;
        if (call.method === 'create') facts.createdByScreens = true;
        else facts.changedByScreens = true;
        for (const [field, value] of call.values) {
          if (!textFields.has(field)) continue;
          if (USER_ID_RE.test(value) && /^[\w.?\s]+$/.test(value)) {
            facts.people.add(field);
            if (call.method === 'create') facts.author ??= field;
          }
        }
      }
    }
    facts.author ??= seedAuthor;
    // Rows a screen adds naming another person (`toId: person.ownerId`).
    for (const file of files) {
      for (const call of file.calls) {
        if (call.collection !== name || call.method !== 'create') continue;
        for (const [field, value] of call.values) {
          if (
            field !== facts.author &&
            facts.people.has(field) &&
            !USER_ID_RE.test(value) &&
            /^[\w?.]+$/.test(value)
          )
            facts.namesOther = true;
        }
      }
    }
    for (const row of rows) {
      for (const [field, value] of Object.entries(row)) {
        if (field !== facts.author && facts.people.has(field) && refKey(value) === SEED_ME)
          facts.meElsewhere = true;
      }
    }
    if (rows.length === 0) facts.allNameMe = true;
    out.set(name, facts);
  }
  // What the screens compare with the signed-in person.
  for (const file of files) {
    const { source } = file;
    const readHere = [...file.reads].filter((name) => out.has(name));
    const owners = (field: string) => {
      const here = readHere.filter(
        (name) => out.get(name)!.collection.fields[field]?.type === 'text',
      );
      return here.length > 0
        ? here
        : [...out.keys()].filter(
            (name) => out.get(name)!.collection.fields[field]?.type === 'text',
          );
    };
    // `where: { ownerId: user.id }` on a read hook.
    for (const match of source.matchAll(READ_HOOK_RE)) {
      const collection = match[4]!;
      const facts = out.get(collection);
      if (!facts) continue;
      const after = skipSpace(source, match.index + match[0].length);
      if (source[after] !== ',') continue;
      const open = skipSpace(source, after + 1);
      for (const entry of objectEntries(source, open)) {
        if (entry.key !== 'where' || !entry.value.startsWith('{')) continue;
        const at = source.indexOf(entry.value, open);
        for (const where of objectEntries(source, at)) {
          if (USER_ID_RE.test(where.value)) {
            facts.narrowed.add(where.key);
            if (where.key !== 'createdBy') facts.people.add(where.key);
          }
        }
      }
    }
    // `likes.records.filter((like) => like.fromId === user.id)`.
    for (const match of source.matchAll(/\b(\w+)(?:\s*\.\s*records)?\s*\.\s*filter\s*\(/g)) {
      const collections = file.data.get(match[1]!);
      if (!collections) continue;
      const open = match.index + match[0].length;
      const callback = source.slice(open, groupEnd(source, open));
      const param = /^\s*\(?\s*(\w+)/.exec(callback)?.[1];
      if (!param) continue;
      const compare = new RegExp(
        `\\b${param}\\??\\.(\\w+)\\s*===?\\s*${USER_ID}|${USER_ID}\\s*===?\\s*${param}\\??\\.(\\w+)`,
        'g',
      );
      for (const found of callback.matchAll(compare)) {
        const field = found[1] ?? found[2]!;
        for (const collection of collections) {
          const facts = out.get(collection);
          if (facts && (field === 'createdBy' || facts.collection.fields[field]?.type === 'text')) {
            facts.narrowed.add(field);
            if (field !== 'createdBy') facts.people.add(field);
          }
        }
      }
    }
    // "The other person": `m.aId === user.id ? m.bId : m.aId`, `m.aId === user.id || m.bId === user.id`.
    const pairPatterns = [
      new RegExp(
        `(\\w+)\\??\\.(\\w+)\\s*===?\\s*${USER_ID}\\s*\\?\\s*\\1\\??\\.(\\w+)\\s*:\\s*\\1\\??\\.(\\w+)`,
        'g',
      ),
      new RegExp(
        `\\w+\\??\\.(\\w+)\\s*===?\\s*${USER_ID}\\s*\\|\\|\\s*\\w+\\??\\.(\\w+)\\s*===?\\s*${USER_ID}`,
        'g',
      ),
      new RegExp(
        `\\[\\s*\\w+\\??\\.(\\w+)\\s*,\\s*\\w+\\??\\.(\\w+)\\s*\\]\\s*\\.includes\\(\\s*${USER_ID}`,
        'g',
      ),
    ];
    pairPatterns.forEach((pattern, index) => {
      for (const found of source.matchAll(pattern)) {
        const named = index === 0 ? [found[2]!, found[3]!, found[4]!] : [found[1]!, found[2]!];
        const unique = [...new Set(named)];
        if (unique.length < 2) continue;
        for (const collection of owners(unique[0]!)) {
          const facts = out.get(collection)!;
          if (unique.every((field) => facts.collection.fields[field]?.type === 'text')) {
            facts.pairs.push(unique);
            for (const field of unique) facts.people.add(field);
          }
        }
      }
    });
  }
  return out;
}

/** The field linking a row to a participants record (`matchId` → matches), if any. */
function linkTo(
  facts: CollectionFacts,
  schema: SchemaJson,
  participants: ReadonlySet<string>,
): { field: string; target: string } | null {
  for (const [field, spec] of Object.entries(facts.collection.fields)) {
    let target: string | null = null;
    if (spec.type === 'relation' && !spec.many && typeof spec.to === 'string') target = spec.to;
    else if (spec.type === 'text')
      target = collectionForIdField(schema as unknown as AppSchema, field);
    if (target && target !== facts.name && participants.has(target)) return { field, target };
  }
  return null;
}

function isPersonalField(name: string, field: FieldJson, values: unknown[]): boolean {
  if (field.type === 'email' || field.type === 'phone') return true;
  if (field.type !== 'text') return false;
  if (PERSONAL_NAME_RE.test(name) || /(?:Email|Phone)$/.test(name)) return true;
  const strings = values.filter((value): value is string => typeof value === 'string');
  return (
    strings.length > 0 &&
    (strings.every((value) => EMAIL_RE.test(value)) ||
      (/phone|mobile|tel/i.test(name) && strings.every((value) => PHONE_RE.test(value))))
  );
}

function decide(
  facts: CollectionFacts,
  schema: SchemaJson,
  base: Map<string, CollectionDecision>,
  seed: AppSeed,
): CollectionDecision {
  const { collection, name } = facts;
  const label = collection.label || name;
  const personal = Object.entries(collection.fields)
    .filter(([field, spec]) =>
      collection.kind === 'user-data'
        ? isPersonalField(
            field,
            spec,
            (seed[name] ?? []).map((row) => row[field]),
          )
        : false,
    )
    .map(([field]) => field);
  const roles = [...new Set(facts.readers.flatMap((file) => file.roles))];
  const roleWrites = facts.readers.some(
    (file) => file.roles.length > 0 && file.calls.some((call) => call.collection === name),
  );
  const common = { collection: name, label, author: null, personal, roles, roleWrites };
  if (collection.kind !== 'user-data') {
    return {
      ...common,
      kind: 'content',
      read: 'public',
      write: 'owner',
      personal: [],
      why: 'the owner content',
    };
  }
  const author = facts.author;
  const user = { ...common, kind: 'user-data' as const, author };
  const shownSignedOut = facts.readers.some((file) => file.page && !file.gated);
  const shared = shownSignedOut ? ('public' as const) : ('members' as const);
  if (facts.selfNaming) {
    return { ...user, read: shared, write: 'own', why: 'each row is a person' };
  }
  const pair = facts.pairs.find((fields) => fields.every((field) => facts.people.has(field)));
  if (pair) {
    return {
      ...user,
      read: 'participants',
      write: 'participants',
      participants: pair.slice(0, 3),
      why: 'screens show the other person',
    };
  }
  const link = linkTo(
    facts,
    schema,
    new Set([...base].filter(([, d]) => d.read === 'participants' && !d.via).map(([n]) => n)),
  );
  if (link) {
    return {
      ...user,
      read: 'participants',
      write: 'participants',
      participants: [link.field],
      via: link.target,
      why: `inside a ${link.target} record`,
    };
  }
  if ((author && facts.narrowed.has(author)) || facts.narrowed.has('createdBy')) {
    return { ...user, read: 'own', write: 'own', why: 'screens show each person their own' };
  }
  if (facts.onlyMe) {
    return { ...user, read: 'own', write: 'own', why: 'sample rows are all the viewer own' };
  }
  const people = [...facts.people].filter((field) => collection.fields[field]?.type === 'text');
  if (people.length >= 2 && facts.allNameMe && (facts.namesOther || facts.meElsewhere)) {
    const ordered = author ? [author, ...people.filter((field) => field !== author)] : people;
    return {
      ...user,
      read: 'participants',
      write: 'participants',
      participants: ordered.slice(0, 3),
      why: 'a row between two people',
    };
  }
  return {
    ...user,
    read: shared,
    // Screens that change rows others added (moving a card on a team board): anyone signed in may.
    write: facts.changedByScreens ? 'members' : 'own',
    why: shownSignedOut ? 'shown to everyone' : 'shared among signed-in people',
  };
}

function accessOf(decision: CollectionDecision): AppAccess {
  if (decision.read === 'participants') return `participants:${decision.participants!.join(',')}`;
  if (decision.kind === 'content') return 'public';
  if (decision.write === 'members' && (decision.read === 'public' || decision.read === 'members'))
    return { read: decision.read, write: 'members' };
  return decision.read;
}

export type ActionGrants = Record<
  string,
  Partial<Record<'create' | 'update' | 'delete', string[]>>
>;

/** The live `app/schema.json`: the sample one with each collection's access, hand rules and personal fields. */
export function composeSchema(
  base: SchemaJson,
  decisions: readonly CollectionDecision[],
  grants: ActionGrants = {},
): { json: SchemaJson; schema: AppSchema } | { error: string } {
  const json = structuredClone(base);
  for (const decision of decisions) {
    const collection = json.collections[decision.collection];
    if (!collection) continue;
    delete collection.rules;
    delete collection.actionAccess;
    collection.access = accessOf(decision);
    const granted = grants[decision.collection];
    if (granted && Object.values(granted).some((names) => (names?.length ?? 0) > 0)) {
      collection.actionAccess = granted;
    }
    for (const field of decision.personal) {
      const spec = collection.fields[field];
      if (spec && spec.type === 'text') spec.personal = true;
    }
  }
  // Rules on top of the presets need the whole schema (participants through another collection).
  const preset = AppSchemaSchema.safeParse(json);
  if (!preset.success) return { error: preset.error.issues[0]?.message ?? 'invalid schema' };
  for (const decision of decisions) {
    const collection = json.collections[decision.collection];
    const parsed = preset.data.collections[decision.collection];
    if (!collection || !parsed || decision.kind !== 'user-data') continue;
    const rules = accessRules(parsed, preset.data).rules;
    const hand: Record<string, string> = {};
    const { author } = decision;
    if (author && collection.fields[author]?.type === 'text') {
      if (
        rules.create &&
        rules.create !== 'owner' &&
        !rules.create.includes(`data.${author} == auth.id`)
      )
        hand.create = `${rules.create} && data.${author} == auth.id`;
      if (
        rules.update &&
        rules.update !== 'owner' &&
        !rules.update.includes(`changed('${author}')`)
      )
        hand.update = `${rules.update} && !changed('${author}')`;
    }
    if (decision.roles.length > 0 && rules.list !== 'true') {
      const anyRole = decision.roles.map((role) => `role('${role}')`).join(' || ');
      hand.list = `(${rules.list ?? 'owner'}) || ${anyRole}`;
      hand.view = `(${rules.view ?? 'owner'}) || ${anyRole}`;
      if (decision.roleWrites) {
        hand.update = `(${hand.update ?? rules.update ?? 'owner'}) || ${anyRole}`;
        hand.delete = `(${rules.delete ?? 'owner'}) || ${anyRole}`;
      }
    }
    if (Object.keys(hand).length > 0) collection.rules = hand;
    // A personal field is read by whoever reads its record privately: the person who added it, or its people.
    const privateRead =
      decision.read === 'participants'
        ? (rules.view ?? 'createdBy == auth.id')
        : 'createdBy == auth.id';
    for (const field of Object.keys(collection.fields)) {
      const spec = collection.fields[field]!;
      if (
        (spec.personal || spec.type === 'email' || spec.type === 'phone') &&
        spec.personal !== false &&
        !spec.read
      ) {
        spec.read = privateRead;
      }
    }
  }
  const final = AppSchemaSchema.safeParse(json);
  if (final.success) return { json, schema: final.data };
  // A rule the checker refuses: keep the presets alone (always valid, never looser).
  for (const collection of Object.values(json.collections)) {
    delete collection.rules;
    for (const spec of Object.values(collection.fields)) delete spec.read;
  }
  const fallback = AppSchemaSchema.safeParse(json);
  return fallback.success
    ? { json, schema: fallback.data }
    : { error: fallback.error.issues[0]?.message ?? 'invalid schema' };
}

/** Writes a screen makes only after a check the live rules can't let it do (or that only the server can do fairly). */
function logicProblems(
  files: FileFacts[],
  decisions: ReadonlyMap<string, CollectionDecision>,
  facts: ReadonlyMap<string, CollectionFacts>,
): LogicProblem[] {
  const problems: LogicProblem[] = [];
  for (const file of files) {
    for (const call of file.calls) {
      const start = handlerStart(file.source, call.index);
      if (start < 0) continue;
      const before = file.source.slice(start, call.index);
      const statementStart = Math.max(
        before.lastIndexOf(';'),
        before.lastIndexOf('{'),
        before.lastIndexOf('\n'),
      );
      const conditions = [...ifConditions(before), before.slice(statementStart + 1)].filter(
        (text) => /\S/.test(text),
      );
      const reads = new Set<string>();
      const used: string[] = [];
      for (const condition of conditions) {
        for (const [name, collections] of file.data) {
          if (!new RegExp(`\\b${name}\\b`).test(condition)) continue;
          // Through what it was computed from, a few levels.
          const chain = [condition];
          let current = name;
          for (let depth = 0; depth < 4; depth += 1) {
            const init = file.inits.get(current);
            if (!init) break;
            chain.push(init);
            current =
              [...file.data.keys()].find(
                (other) => other !== current && new RegExp(`\\b${other}\\b`).test(init),
              ) ?? '';
          }
          const text = chain.join('\n');
          const ruleUse =
            RULE_USE_RE.test(text) ||
            /\.\s*(?:filter|find)\s*\([^]*?\.(?!id\b)\w+\s*[!=]==?/.test(text);
          if (!ruleUse) continue;
          for (const collection of collections) {
            const decision = decisions.get(collection);
            if (!decision || decision.kind !== 'user-data' || collection === call.collection)
              continue;
            if (decision.read === 'own') {
              // The person's own rows are theirs to check, unless the check looks at rows naming them by someone else.
              const others = [...(facts.get(collection)?.people ?? [])].filter(
                (field) => field !== decision.author,
              );
              const peeks = others.some((field) =>
                new RegExp(
                  `\\.${field}\\s*===?\\s*${USER_ID}|${USER_ID}\\s*===?\\s*\\w+\\??\\.${field}\\b`,
                ).test(text),
              );
              if (!peeks) continue;
            }
            reads.add(collection);
            used.push(condition.trim());
          }
        }
      }
      if (reads.size === 0) continue;
      const end = groupEnd(file.source, start + 1);
      const writes = [
        ...new Set(
          file.calls
            .filter((other) => other.index > start && other.index < end)
            .map((other) => other.collection),
        ),
      ];
      problems.push({
        file: file.path,
        collection: call.collection,
        method: call.method,
        reads: [...reads],
        writes,
        condition: [...new Set(used)].join(' / ').slice(0, 300),
      });
    }
  }
  // One per handler and collection.
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const key = `${problem.file} ${problem.collection} ${problem.method}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function screenFacts(files: ReadonlyMap<string, string>): FileFacts[] {
  const access = pageAccess(files);
  return [...files]
    .filter(([path]) => path.startsWith('src/') && /\.tsx?$/.test(path))
    .map(([path, source]) => fileFacts(path, source, access.get(path)));
}

/** K3: who sees what, and which screens need their check moved to the server. */
export function planMakeReal(files: ReadonlyMap<string, string>): MakeRealPlan {
  if (!isSampleMode(files)) return { ok: false, reason: 'The app already uses saved data.' };
  const base = parseJson<SchemaJson>(files.get(APP_SCHEMA_PATH));
  if (!base?.collections || Object.keys(base.collections).length === 0) {
    return { ok: false, reason: 'The app has no data to set up yet.', nothing: true };
  }
  const { seed } = parseSeed(files.get(APP_SEED_PATH));
  const parsed = AppSchemaSchema.safeParse(base);
  const people = new Set(
    seedPeople(seed, parsed.success ? parsed.data : null).map((person) => person.key),
  );
  const screens = screenFacts(files);
  const facts = collectionFacts(base, seed, people, screens);
  // Two passes: rows inside a participants record follow it.
  const first = new Map<string, CollectionDecision>();
  for (const item of facts.values()) first.set(item.name, decide(item, base, new Map(), seed));
  const decisions = new Map<string, CollectionDecision>();
  for (const item of facts.values()) decisions.set(item.name, decide(item, base, first, seed));
  const composed = composeSchema(base, [...decisions.values()]);
  if ('error' in composed) return { ok: false, reason: composed.error };
  return {
    ok: true,
    decisions: [...decisions.values()],
    logic: logicProblems(screens, decisions, facts),
    schema: composed.schema,
  };
}

/** `app/auth.json` with sign-in on: open sign-up, the roles role-only pages (and actions) name, the owner's own
 * choices kept. */
export function liveAuth(files: ReadonlyMap<string, string>): string {
  const current = parseJson<Json>(files.get(AUTH_PATH)) ?? {};
  const actions = parseJson<{ actions?: Record<string, { roles?: unknown }> }>(
    files.get(ACTIONS_PATH),
  );
  const pageRoles = [
    ...pageAccess(files).values(),
    ...Object.values(actions?.actions ?? {}).map((action) => action.roles),
  ].flatMap((access) =>
    Array.isArray(access) ? access.filter((role): role is string => typeof role === 'string') : [],
  );
  const roles = [
    ...new Set([
      ...(Array.isArray(current.roles)
        ? (current.roles as unknown[]).filter((r): r is string => typeof r === 'string')
        : []),
      'member',
      ...pageRoles,
    ]),
  ].filter((role) => role !== 'owner' && /^[a-z][a-z0-9_-]{0,39}$/.test(role));
  const next = {
    ...current,
    version: 1,
    signup: current.signup === 'closed' ? 'closed' : 'open',
    roles,
    defaultRole:
      typeof current.defaultRole === 'string' && roles.includes(current.defaultRole)
        ? current.defaultRole
        : 'member',
  };
  const checked = AppAuthSchema.safeParse(next);
  return `${JSON.stringify(checked.success ? next : { version: 1, signup: 'open', roles: ['member'], defaultRole: 'member' }, null, 2)}\n`;
}

/** The collections each action creates or changes (`app/actions.json`). */
function actionWrites(
  actionsText: string | undefined,
): Map<string, { create: Set<string>; update: Set<string>; delete: Set<string> }> {
  const out = new Map<string, { create: Set<string>; update: Set<string>; delete: Set<string> }>();
  const parsed = AppActionsSchema.safeParse(parseJson(actionsText));
  if (!parsed.success) return out;
  for (const [name, action] of Object.entries(parsed.data.actions)) {
    const writes = {
      create: new Set<string>(),
      update: new Set<string>(),
      delete: new Set<string>(),
    };
    for (const step of Object.values(action.steps)) {
      if (
        step.collection &&
        (step.op === 'create' || step.op === 'update' || step.op === 'delete')
      ) {
        writes[step.op].add(step.collection);
      }
    }
    out.set(name, writes);
  }
  return out;
}

/**
 * K3's grants: each collection the moved logic writes, granted to the actions that write it, once no screen still adds
 * (or changes) it directly. With the create grant the preset's direct create is off (`accessRules`), so a match is
 * made only by the action that finds the like back.
 */
export function grantsFor(
  files: ReadonlyMap<string, string>,
  logic: readonly LogicProblem[],
): ActionGrants {
  const writes = actionWrites(files.get(ACTIONS_PATH));
  const screens = screenFacts(files);
  const moved = new Set(logic.flatMap((problem) => problem.writes));
  const grants: ActionGrants = {};
  for (const collection of moved) {
    const direct = screens
      .flatMap((file) => file.calls)
      .filter((call) => call.collection === collection);
    for (const op of ['create', 'update', 'delete'] as const) {
      const method = op === 'delete' ? 'remove' : op;
      if (direct.some((call) => call.method === method)) continue;
      const actions = [...writes].filter(([, w]) => w[op].has(collection)).map(([name]) => name);
      if (actions.length > 0) (grants[collection] ??= {})[op] = actions.toSorted();
    }
  }
  return grants;
}

/**
 * The moved checks ran in the screens for anyone signed in, so their actions stay open to everyone signed in: an action
 * that lists roles also gets the role new people have (the model named "customer"; people sign up as "member").
 */
function everyoneMayRun(actionsText: string, files: ReadonlyMap<string, string>): string {
  const parsed = parseJson<{ actions?: Record<string, { roles?: unknown }> }>(actionsText);
  if (!parsed?.actions) return actionsText;
  const auth = parseJson<Json>(files.get(AUTH_PATH));
  const role = typeof auth?.defaultRole === 'string' ? auth.defaultRole : 'member';
  let changed = false;
  for (const action of Object.values(parsed.actions)) {
    if (Array.isArray(action.roles) && action.roles.length > 0 && !action.roles.includes(role)) {
      action.roles = [...(action.roles as unknown[]), role];
      changed = true;
    }
  }
  return changed ? `${JSON.stringify(parsed, null, 2)}\n` : actionsText;
}

/** Paths the model step may write: the actions file and the screens. */
export function modelMayWrite(path: string): boolean {
  return (
    path === ACTIONS_PATH || (/^src\/[A-Za-z0-9_/-]+\.tsx?$/.test(path) && !path.includes('..'))
  );
}

export interface MakeRealWrite {
  /** Every file the one save writes (full contents). */
  files: Map<string, string>;
  schema: AppSchema;
  grants: ActionGrants;
}

/**
 * The one save: the live schema (with the actions' grants), sign-in, the data mode set to live, and the model's
 * actions and screens when there were checks to move. Null when the schema can't be made valid.
 */
export function makeRealFiles(
  files: ReadonlyMap<string, string>,
  plan: Extract<MakeRealPlan, { ok: true }>,
  movedFiles: ReadonlyMap<string, string> = new Map(),
): MakeRealWrite | { error: string } {
  let moved = movedFiles;
  const next = new Map(files);
  for (const [path, content] of moved) {
    if (modelMayWrite(path)) next.set(path, content);
  }
  const movedActions = moved.get(ACTIONS_PATH);
  if (movedActions !== undefined) {
    const opened = everyoneMayRun(movedActions, files);
    next.set(ACTIONS_PATH, opened);
    moved = new Map(moved).set(ACTIONS_PATH, opened);
  }
  const grants = moved.size > 0 ? grantsFor(next, plan.logic) : {};
  const base = parseJson<SchemaJson>(files.get(APP_SCHEMA_PATH))!;
  const composed = composeSchema(base, plan.decisions, grants);
  if ('error' in composed) return composed;
  const out = new Map<string, string>();
  for (const [path, content] of moved) {
    if (modelMayWrite(path) && files.get(path) !== content) out.set(path, content);
  }
  out.set(APP_SCHEMA_PATH, `${JSON.stringify(composed.json, null, 2)}\n`);
  if (plan.decisions.some((decision) => decision.kind === 'user-data') || files.has(AUTH_PATH)) {
    out.set(AUTH_PATH, liveAuth(next));
  }
  out.set(APP_DATA_PATH, LIVE_DATA_FILE);
  return { files: out, schema: composed.schema, grants };
}

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** What changed, in the owner's words: no presets, rules or file names. */
export function makeRealReply(
  plan: Extract<MakeRealPlan, { ok: true }>,
  options: { movedLine?: string | null; publishing?: boolean; auto?: boolean } = {},
): string {
  const lines: string[] = [];
  const visitor = plan.decisions.filter((decision) => decision.kind === 'user-data');
  if (visitor.length > 0) lines.push('People now sign in with their email.');
  const name = (decision: CollectionDecision) => lower(decision.label);
  const own = visitor.filter((d) => d.read === 'own').map(name);
  const between = visitor.filter((d) => d.read === 'participants' && !d.via);
  const inside = visitor.filter((d) => d.read === 'participants' && d.via);
  if (own.length > 0 || between.length > 0) {
    const parts = [
      ...(own.length > 0 ? [`their own ${list(own)}`] : []),
      ...(between.length > 0
        ? [
            `their ${list(between.map(name))}${inside.length > 0 ? ` and the ${list(inside.map(name))} in them` : ''}`,
          ]
        : []),
    ];
    lines.push(`Each person sees only ${parts.join(' and ')}.`);
  } else if (inside.length > 0) {
    lines.push(`Only the people in them see the ${list(inside.map(name))}.`);
  }
  const everyone = visitor.filter((d) => d.read === 'public');
  const members = visitor.filter((d) => d.read === 'members');
  for (const [group, who] of [
    [everyone, 'Anyone can see'],
    [members, 'Everyone signed in sees'],
  ] as const) {
    if (group.length === 0) continue;
    const shared = group.filter((d) => d.write === 'members').map(name);
    lines.push(
      `${who} the ${list(group.map(name))}${shared.length > 0 ? `, and anyone signed in can change the ${list(shared)}` : ''}${shared.length < group.length ? `; each person changes only what they added` : ''}.`,
    );
  }
  if (visitor.some((d) => d.roles.length > 0)) {
    const roles = [...new Set(visitor.flatMap((d) => d.roles))];
    lines.push(`People you give the ${list(roles)} role in Users see everything their pages show.`);
  }
  if (visitor.some((d) => d.personal.length > 0))
    lines.push('Emails and phone numbers stay private.');
  if (options.movedLine) lines.push(options.movedLine);
  const content = plan.decisions.filter((d) => d.kind === 'content').map(name);
  if (content.length > 0) lines.push(`You still manage the ${list(content)} yourself.`);
  lines.push(
    'Your preview keeps the sample people to try it with; the live app starts with real people only.',
  );
  if (!options.publishing && !options.auto)
    lines.push('If you want it back the way it was, undo this change.');
  return lines.join(' ');
}

/** One line per decision, for the logs and tests. */
export function describeDecisions(decisions: readonly CollectionDecision[]): string[] {
  return decisions.map((decision) => {
    const access = accessOf(decision);
    return `${decision.collection}: ${typeof access === 'string' ? access : `read ${access.read}, write ${access.write}`} (${decision.why})`;
  });
}
