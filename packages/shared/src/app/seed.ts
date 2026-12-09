import { BUILT_IN_FIELDS, type AppCollection, type AppSchema } from './schema';
import { checkRecordInput } from './records';

/**
 * BUILDER-ENHANCEMENTS J4/J5: an app's sample data, written by the model as a file in the same reply as its screens and
 * loaded by code into the PREVIEW only (never the live site), marked as samples.
 *
 * `app/seed.json` maps a collection to its sample rows:
 *
 * ```json
 * { "profiles": [{ "$key": "ana", "ownerId": "$ana", "name": "Ana", "photos": ["pexels:portrait woman smiling"] }],
 *   "likes":    [{ "fromId": "$ana", "toId": "$me" }],
 *   "matches":  [{ "$key": "anaMatch", "aId": "$ana", "bId": "$me" }],
 *   "messages": [{ "matchId": "$anaMatch", "senderId": "$ana", "text": "Coffee this week?" }] }
 * ```
 *
 * - `"$key"` names a row. `"$<key>"` in a relation field is that row's id. In any other field it's a person's account
 *   id when `<key>` is a person, else the row's id. People: `me` (whoever views the preview: the demo member), a row
 *   that names itself (`"ownerId": "$ana"` on row `ana`), and any `$<key>` no row has. `"$<collection>.<n>"` is row n.
 * - `"pexels:<query>"` anywhere is a stock photo found by code.
 * - `createdBy` (built in) may be set (`"createdBy": "$ana"`); otherwise it's the row's own person, else the first
 *   person a field names, else `$me` (so `own` and `participants` presets show the row to the right people).
 * - Where rows go (owner decision 2026-11-10): visitor data (a `user-data` collection, or any row naming `$me` or a
 *   demo person) loads into the preview only; the owner's content (a `content` collection's rows naming nobody) goes
 *   live too, marked Sample, like the store's catalog, so the owner edits or deletes it and a published app has it.
 * - Types come from `app/schema.json`; nothing is inferred. Rows of collections the saved schema lacks wait (a partial
 *   save held the schema back) and load once it saves.
 */

export const APP_SEED_PATH = 'app/seed.json';
/** Rows a listed collection should start with (fewer, and one cheap call adds more). */
export const SEED_MIN_ROWS = 5;
/** Most rows loaded per collection, and in all. */
export const SEED_MAX_ROWS = 40;
export const SEED_MAX_TOTAL = 200;
/** The viewing preview member. */
export const SEED_ME = 'me';
/** The demo member's name when the seed gives none. */
export const DEMO_MEMBER_NAME = 'Sam';

/**
 * How the model writes the seed: one source for the first build's backend reference (`app-reference.ts`) and the
 * cheap call that tops it up (`stages/app-seed.ts`), so both write the format the loader reads.
 */
export const SEED_RULES = [
  `Sample data goes in \`${APP_SEED_PATH}\`, in the same write as the screens: \`{ "<collection>": [rows] }\`, ${SEED_MIN_ROWS} to 8 rows for each collection a screen lists, fitting this app. Marked samples: people and activity stay in the preview; content goes live for the owner to edit.`,
  'Fields and types as in app/schema.json. "$key": "ana" names a row. "$ana" is that row in a relation field; elsewhere it is ana\'s account id when ana is a person (a row naming itself, "ownerId": "$ana", or a key no row has), else the row\'s id. "$me" is the member viewing the preview, signed in.',
  'Make it lived in: others who acted (2 or more like $me, not yet answered by $me; another matched with $me, with a short chat) and some rows of $me\'s own; "createdBy": "$ana" when no field names who made a row. Photos: "pexels:<subject>" (portraits for people).',
] as const;

export type SeedRow = Record<string, unknown>;
export type AppSeed = Record<string, SeedRow[]>;

const KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const REF_RE = /^\$([A-Za-z][A-Za-z0-9_-]{0,39})(?:\.(\d{1,3}))?$/;
const PEXELS_PREFIX = 'pexels:';
const BUILT_IN = new Set<string>(BUILT_IN_FIELDS);
/** Fields a person's display name is read from, after the collection's titleField. */
const NAME_FIELDS = ['name', 'displayName', 'fullName', 'firstName', 'username', 'title'];

/** The seed file, leniently: anything that isn't a list of rows is a problem line, never a thrown error. */
export function parseSeed(text: string | undefined | null): { seed: AppSeed; problems: string[] } {
  if (text === undefined || text === null || !text.trim()) {
    return { seed: {}, problems: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      seed: {},
      problems: [`${APP_SEED_PATH} isn't valid JSON: ${String(error).slice(0, 120)}`],
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      seed: {},
      problems: [`${APP_SEED_PATH} is an object of collections, each a list of rows`],
    };
  }
  const body = parsed as Record<string, unknown>;
  // `{ "collections": { ... } }` is read the same way.
  const source =
    body.collections && typeof body.collections === 'object' && !Array.isArray(body.collections)
      ? (body.collections as Record<string, unknown>)
      : body;
  const seed: AppSeed = {};
  const problems: string[] = [];
  for (const [name, rows] of Object.entries(source)) {
    if (name === 'version' || name === '$schema') {
      continue;
    }
    if (!Array.isArray(rows)) {
      problems.push(`${name} should be a list of rows`);
      continue;
    }
    seed[name] = rows.filter(
      (row): row is SeedRow => Boolean(row) && typeof row === 'object' && !Array.isArray(row),
    );
    if (seed[name].length < rows.length) {
      problems.push(`${name} has entries that aren't rows (objects); they were left out`);
    }
  }
  return { seed, problems };
}

/** A person the seed names. `me` is the viewing preview member. */
export interface SeedPerson {
  key: string;
  me: boolean;
  /** From the person's own row (its title or name field), else null (`me` falls back to DEMO_MEMBER_NAME). */
  name: string | null;
}

function refOf(value: unknown): { key: string; index: number | null } | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = REF_RE.exec(value);
  return match ? { key: match[1]!, index: match[2] === undefined ? null : Number(match[2]) } : null;
}

function rowKey(row: SeedRow): string | null {
  return typeof row.$key === 'string' && KEY_RE.test(row.$key) ? row.$key : null;
}

function isRelation(collection: AppCollection | undefined, field: string): boolean {
  return collection?.fields[field]?.type === 'relation';
}

/** The values a field holds: one, or each of a list. */
function valuesOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

function displayName(collection: AppCollection | undefined, row: SeedRow): string | null {
  const candidates = [collection?.titleField, ...NAME_FIELDS].filter(Boolean) as string[];
  for (const field of candidates) {
    const value = row[field];
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 40);
    }
  }
  return null;
}

/** Every person the seed names (`me` first), with a display name where their own row has one. */
export function seedPeople(seed: AppSeed, schema: AppSchema | null): SeedPerson[] {
  const rowKeys = new Map<string, { collection: string; row: SeedRow }>();
  for (const [collection, rows] of Object.entries(seed)) {
    for (const row of rows) {
      const key = rowKey(row);
      if (key && !rowKeys.has(key)) {
        rowKeys.set(key, { collection, row });
      }
    }
  }
  const people = new Set<string>([SEED_ME]);
  for (const [name, rows] of Object.entries(seed)) {
    const collection = schema?.collections[name];
    for (const row of rows) {
      const own = rowKey(row);
      for (const [field, value] of Object.entries(row)) {
        if (field === '$key' || isRelation(collection, field)) {
          continue;
        }
        for (const item of valuesOf(value)) {
          const ref = refOf(item);
          if (!ref || ref.index !== null) {
            continue;
          }
          // A row naming itself is a person; so is a key no row has.
          if (ref.key === own || !rowKeys.has(ref.key)) {
            people.add(ref.key);
          }
        }
      }
    }
  }
  return [...people].map((key) => {
    const own = rowKeys.get(key);
    return {
      key,
      me: key === SEED_ME,
      name: own ? displayName(schema?.collections[own.collection], own.row) : null,
    };
  });
}

/** Ids for the seed's people and rows: stable per project, so a reload keeps every link (backend `seed-ids.ts`). */
export interface SeedIds {
  person(key: string): string;
  /** A row by its `$key`, or by `<collection>.<index>` when it has none. */
  row(collection: string, keyOrIndex: string): string;
}

export interface ResolvedSeedRow {
  collection: string;
  index: number;
  key: string | null;
  id: string;
  /** Field values with references resolved; photos are still `pexels:` queries until `withPhotos`. */
  values: Record<string, unknown>;
  createdBy: string | null;
  /** The row names the viewing member (`$me`). */
  me: boolean;
  /** The row names a person (`$me` or a demo person) in a field or `createdBy`: visitor data, preview only. */
  person: boolean;
}

export interface ResolvedSeed {
  rows: ResolvedSeedRow[];
  people: SeedPerson[];
  /** One line per value left out (an unknown field, a link to nothing). The rest still loads. */
  problems: string[];
  /** Collections the saved schema doesn't have yet: their rows wait for it (a partial save held it back). */
  waiting: string[];
}

/**
 * The seed's rows with every `$` reference resolved against `schema`. Built-in fields other than `createdBy` and
 * unknown fields are left out (one problem line each); rows over the per-collection and total limits are cut.
 */
export function resolveSeed(seed: AppSeed, schema: AppSchema | null, ids: SeedIds): ResolvedSeed {
  const problems: string[] = [];
  const waiting: string[] = [];
  const people = seedPeople(seed, schema);
  const personKeys = new Set(people.map((person) => person.key));
  const rowsByKey = new Map<string, { collection: string; id: string }>();
  const listed: { collection: string; index: number; row: SeedRow; id: string }[] = [];
  let total = 0;
  for (const [name, rows] of Object.entries(seed)) {
    if (!schema?.collections[name]) {
      waiting.push(name);
      continue;
    }
    if (schema.collections[name].kind === 'system') {
      problems.push(`${name} is the platform's own collection; its rows were left out`);
      continue;
    }
    const kept = rows.slice(0, Math.max(0, Math.min(SEED_MAX_ROWS, SEED_MAX_TOTAL - total)));
    if (kept.length < rows.length) {
      problems.push(`${name}: only the first ${kept.length} rows load`);
    }
    total += kept.length;
    for (const [index, row] of kept.entries()) {
      const key = rowKey(row);
      const id = ids.row(name, key ?? `${name}.${index}`);
      if (key && !rowsByKey.has(key)) {
        rowsByKey.set(key, { collection: name, id });
      }
      listed.push({ collection: name, index, row, id });
    }
  }
  const byPosition = (collection: string, index: number) =>
    listed.find((entry) => entry.collection === collection && entry.index === index)?.id ?? null;

  const resolved: ResolvedSeedRow[] = [];
  for (const { collection: name, index, row, id } of listed) {
    const collection = schema!.collections[name]!;
    const at = `${name}[${index}]`;
    const own = rowKey(row);
    const values: Record<string, unknown> = {};
    let createdBy: string | null = null;
    let firstPerson: string | null = null;
    let me = false;
    let person = false;
    const resolveOne = (
      field: string,
      item: unknown,
    ): { ok: true; value: unknown } | { ok: false } => {
      const ref = refOf(item);
      if (!ref) {
        return { ok: true, value: item };
      }
      if (ref.index !== null) {
        const target = byPosition(ref.key, ref.index);
        if (!target) {
          problems.push(`${at}.${field}: there's no row ${ref.index} in ${ref.key}`);
          return { ok: false };
        }
        return { ok: true, value: target };
      }
      if (isRelation(collection, field)) {
        const to = (collection.fields[field] as { to: string }).to;
        const target = rowsByKey.get(ref.key);
        if (!target || target.collection !== to) {
          problems.push(`${at}.${field}: $${ref.key} isn't a ${to} row`);
          return { ok: false };
        }
        return { ok: true, value: target.id };
      }
      if (personKeys.has(ref.key)) {
        me ||= ref.key === SEED_ME;
        person = true;
        firstPerson ??= ref.key;
        return { ok: true, value: ids.person(ref.key) };
      }
      const target = rowsByKey.get(ref.key);
      return target ? { ok: true, value: target.id } : { ok: true, value: ids.person(ref.key) };
    };
    for (const [field, value] of Object.entries(row)) {
      if (field === '$key') {
        continue;
      }
      if (field === 'createdBy') {
        const ref = refOf(value);
        if (ref && ref.index === null) {
          createdBy = ids.person(ref.key);
          me ||= ref.key === SEED_ME;
          person = true;
        } else {
          problems.push(`${at}.createdBy should name a person, like "$ana" or "$me"`);
        }
        continue;
      }
      if (BUILT_IN.has(field)) {
        continue;
      }
      if (!collection.fields[field]) {
        problems.push(`${at}.${field} isn't a field of ${name}`);
        continue;
      }
      if (Array.isArray(value)) {
        const items = value.map((item) => resolveOne(field, item));
        values[field] = items
          .filter((item) => item.ok)
          .map((item) => (item as { value: unknown }).value);
      } else {
        const item = resolveOne(field, value);
        if (item.ok) {
          values[field] = item.value;
        }
      }
    }
    if (collection.kind === 'user-data' && createdBy === null) {
      const owner = own && personKeys.has(own) ? own : (firstPerson ?? SEED_ME);
      createdBy = ids.person(owner);
      me ||= owner === SEED_ME;
      person = true;
    }
    resolved.push({ collection: name, index, key: own, id, values, createdBy, me, person });
  }
  return { rows: resolved, people, problems, waiting };
}

/** Every `pexels:<query>` in the rows, once each (for one search per query). */
export function seedPhotoQueries(rows: readonly ResolvedSeedRow[]): string[] {
  const queries = new Set<string>();
  for (const row of rows) {
    for (const value of Object.values(row.values)) {
      for (const item of valuesOf(value)) {
        if (typeof item === 'string' && item.startsWith(PEXELS_PREFIX)) {
          const query = item.slice(PEXELS_PREFIX.length).trim();
          if (query) {
            queries.add(query);
          }
        }
      }
    }
  }
  return [...queries];
}

/**
 * The rows with each `pexels:` query replaced by `photo(query, n)` (the n-th use of that query, so two rows asking for
 * "portrait woman" get different photos). A query with no photo is left out of its list, or the field is dropped.
 */
export function withPhotos(
  rows: readonly ResolvedSeedRow[],
  photo: (query: string, use: number) => string | null,
): ResolvedSeedRow[] {
  const uses = new Map<string, number>();
  const swap = (item: unknown): unknown => {
    if (typeof item !== 'string' || !item.startsWith(PEXELS_PREFIX)) {
      return item;
    }
    const query = item.slice(PEXELS_PREFIX.length).trim();
    const use = uses.get(query) ?? 0;
    uses.set(query, use + 1);
    return photo(query, use) ?? undefined;
  };
  return rows.map((row) => {
    const values: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(row.values)) {
      const next = Array.isArray(value)
        ? value.map(swap).filter((item) => item !== undefined)
        : swap(value);
      if (next !== undefined) {
        values[field] = next;
      }
    }
    return { ...row, values };
  });
}

/**
 * A row's values as the collection takes them (`checkRecordInput`). An optional field with a bad value is left out
 * (one problem line); a row missing a required value is dropped (null).
 */
export function checkSeedRow(
  collection: AppCollection,
  row: ResolvedSeedRow,
  problems: string[],
  options: { assetsBaseUrl?: string } = {},
): { data: Record<string, unknown>; stock?: number | null } | null {
  let input = { ...row.values };
  const at = `${row.collection}[${row.index}]`;
  for (let round = 0; round < 3; round += 1) {
    const checked = checkRecordInput(collection, input, { partial: false, ...options });
    if (checked.problems.length === 0) {
      return checked.values;
    }
    const required = checked.problems.filter(
      (problem) => collection.fields[problem.field]?.required,
    );
    if (required.length > 0) {
      problems.push(`${at} left out: ${required.map((problem) => problem.message).join('; ')}`);
      return null;
    }
    for (const problem of checked.problems) {
      problems.push(`${at}: ${problem.message} (left out)`);
      const { [problem.field]: _dropped, ...rest } = input;
      input = rest;
    }
  }
  return null;
}

/** Collections the app's pages list (`useRecords`, `useLiveQuery`, `useQuery`), from its source files. */
export function listedCollections(
  files: ReadonlyMap<string, string>,
  schema: AppSchema | null,
): string[] {
  const found = new Set<string>();
  const pattern =
    /\buse(?:Records|LiveQuery|Query)\s*(?:<[^>]*>)?\(\s*['"`]([a-z][a-z0-9_]*)['"`]/g;
  for (const [path, source] of files) {
    if (!path.startsWith('src/') || !/\.tsx?$/.test(path)) {
      continue;
    }
    for (const match of source.matchAll(pattern)) {
      if (schema?.collections[match[1]!]) {
        found.add(match[1]!);
      }
    }
  }
  return [...found];
}

/**
 * Listed collections that start with fewer than SEED_MIN_ROWS sample rows. The store's own collections (filled by store
 * setup) and the platform's are never counted.
 */
export function thinSeedCollections(
  seed: AppSeed,
  schema: AppSchema | null,
  listed: readonly string[],
): string[] {
  return listed.filter((name) => {
    const collection = schema?.collections[name];
    return (
      collection &&
      collection.kind !== 'system' &&
      !collection.block &&
      (seed[name]?.length ?? 0) < SEED_MIN_ROWS
    );
  });
}

/** The seed with `extra`'s rows added after each collection's own (a cheap call's top-up). */
export function mergeSeeds(seed: AppSeed, extra: AppSeed): AppSeed {
  const merged: AppSeed = { ...seed };
  const keys = new Set(
    Object.values(seed)
      .flat()
      .map((row) => rowKey(row))
      .filter(Boolean),
  );
  for (const [name, rows] of Object.entries(extra)) {
    const fresh = rows.filter((row) => {
      const key = rowKey(row);
      return !key || !keys.has(key);
    });
    merged[name] = [...(seed[name] ?? []), ...fresh];
  }
  return merged;
}

/** The seed as the file holds it: one row per line, so a diff shows which rows changed. */
export function formatSeed(seed: AppSeed): string {
  const entries = Object.entries(seed).filter(([, rows]) => rows.length > 0);
  if (entries.length === 0) {
    return '{}\n';
  }
  const body = entries
    .map(
      ([name, rows]) =>
        `  ${JSON.stringify(name)}: [\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]`,
    )
    .join(',\n');
  return `{\n${body}\n}\n`;
}

const LIKE_RE = /like|swipe|heart|favou?rite|crush|interest|follow|vote/i;
const MESSAGE_RE = /message|chat|repl|comment|note|conversation/i;

/** Collections that pair two people up once both agreed (a match, a connection). */
const MATCH_RE = /match|connection|pair|friend/i;

/**
 * J8 with J4: a concrete first thing to try in the preview, from the sample data ("Like Ana back: Ana already likes
 * you."), or null. Phrased without pronouns: the seed doesn't say who anyone is.
 *
 * "Like X back" names only someone whose row toward `$me` is a like (no field set to false, which reads as a pass),
 * whom `$me` hasn't answered in that collection, and who isn't already paired with `$me` in a match-like collection:
 * the dev test's seed had `$me` liking and matched with the first two who liked them, so the line named a person the
 * deck never shows.
 */
export function seedTryIt(seed: AppSeed, schema: AppSchema | null): string | null {
  const people = seedPeople(seed, schema);
  const personKeys = new Set(people.map((person) => person.key));
  const named = new Map(
    people
      .filter((person) => !person.me && person.name)
      .map((person) => [person.key, person.name!]),
  );
  /** The people a row names, in field order (`createdBy` first when set). */
  const peopleIn = (row: SeedRow, collection: AppCollection | undefined): string[] => {
    const found: string[] = [];
    const createdBy = refOf(row.createdBy);
    if (createdBy && createdBy.index === null) found.push(createdBy.key);
    for (const [field, value] of Object.entries(row)) {
      if (field === '$key' || field === 'createdBy' || isRelation(collection, field)) {
        continue;
      }
      for (const item of valuesOf(value)) {
        const ref = refOf(item);
        if (ref && ref.index === null && personKeys.has(ref.key) && !found.includes(ref.key)) {
          found.push(ref.key);
        }
      }
    }
    return found;
  };
  const personOf = (row: SeedRow, collection: AppCollection | undefined): string | null => {
    const key = peopleIn(row, collection).find((candidate) => named.has(candidate));
    return key ? named.get(key)! : null;
  };
  const entries = Object.entries(seed).filter(([name]) => schema?.collections[name]);
  const paired = new Set(
    entries
      .filter(([name]) => MATCH_RE.test(name))
      .flatMap(([name, rows]) =>
        rows
          .map((row) => peopleIn(row, schema?.collections[name]))
          .filter((keys) => keys.includes(SEED_ME))
          .flat(),
      ),
  );
  for (const [name, rows] of entries) {
    if (!LIKE_RE.test(name) || MATCH_RE.test(name)) {
      continue;
    }
    const collection = schema?.collections[name];
    // Who made each row: its createdBy, else the first person it names (as `resolveSeed` decides).
    const acts = rows.map((row) => ({ row, people: peopleIn(row, collection) }));
    const answered = new Set(
      acts
        .filter(({ people: keys }) => keys[0] === SEED_ME)
        .flatMap(({ people: keys }) => keys.slice(1)),
    );
    for (const { row, people: keys } of acts) {
      const [actor] = keys;
      const pass = Object.values(row).some((value) => value === false);
      if (
        !actor ||
        actor === SEED_ME ||
        !keys.includes(SEED_ME) ||
        pass ||
        answered.has(actor) ||
        paired.has(actor) ||
        !named.has(actor)
      ) {
        continue;
      }
      const who = named.get(actor)!;
      return `like ${who} back. ${who} already likes you, so it's a match.`;
    }
  }
  for (const [name, rows] of entries) {
    if (!MESSAGE_RE.test(name)) {
      continue;
    }
    for (const row of rows) {
      const who = personOf(row, schema?.collections[name]);
      if (who) {
        return `open your conversation with ${who} and send a reply.`;
      }
    }
  }
  const [first] = entries
    .filter(([name, rows]) => rows.length > 0 && !schema!.collections[name]!.block)
    .toSorted((a, b) => b[1].length - a[1].length);
  if (first) {
    const label = schema!.collections[first[0]]!.label.toLowerCase();
    return `open the preview: it starts with ${first[1].length} sample ${label} to try things on.`;
  }
  return null;
}
