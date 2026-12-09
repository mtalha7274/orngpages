import {
  APP_SCHEMA_PATH,
  APP_SCHEMA_VERSION,
  APP_SEED_PATH,
  BUILT_IN_FIELDS,
  COLLECTION_NAME_RE,
  FIELD_NAME_RE,
  isSampleMode,
  MAX_COLLECTIONS,
  MAX_FIELDS,
  parseSeed,
  seedPeople,
  SYSTEM_FIELDS,
  type AppSeed,
} from '@repo/shared/app';
import { inferFieldType, kindFromUse, type Kind, labelOf } from './schema-follow';

/**
 * BUILDER-ENHANCEMENTS K1: an app's first build is screens plus sample data. The model writes pages and
 * `app/seed.json`; code works out `app/schema.json` from them, so the generated types, the build gate's type check
 * and the seed loader work as they do for a written schema:
 *
 * - Collections: every one the seed fills, and every one a screen reads or writes with the kit hooks.
 * - Fields and types from the seed's values (a number, true or false, an ISO date or time, a `pexels:` photo, a list),
 *   then from what the screens write (`create({ … })`, `update(id, { … })`, `where`, `sort`). What a screen reads that
 *   the seed lacks is added by the save gate's schema follow-up (`schema-follow.ts`), which follows every collection
 *   in sample mode.
 * - Links: `"$key"` naming another row (not a person) makes a relation to that row's collection; `"$ana"` naming a
 *   person (`$me`, a row naming itself, a key no row has) is an account id, a text field.
 * - Kinds: a collection with rows tied to `$me` or a demo person, or one a screen writes, is visitor data
 *   (`user-data`); the rest is the owner's content.
 * - No rules, access, required fields or limits: sample mode's preview is permissive (K2) and the live site keeps
 *   the deny-by-default rules until "Make it real" (K3) sets access from the sample data. Rules or access the model
 *   wrote anyway are taken out (they're K3's, and a rule that doesn't parse would refuse the write).
 *
 * Merged into the schema already there: what it has wins (a field keeps its type), new collections and fields are
 * added, and a content collection a screen now writes becomes visitor data.
 */

interface FieldJson {
  type: string;
  label?: string;
  to?: string;
  many?: boolean;
  read?: string;
  write?: string;
  required?: boolean;
  [key: string]: unknown;
}
interface CollectionJson {
  label?: string;
  kind?: string;
  titleField?: string;
  fields?: Record<string, FieldJson>;
  rules?: Record<string, string>;
  access?: unknown;
  [key: string]: unknown;
}
interface SchemaJson {
  version?: number;
  collections?: Record<string, CollectionJson>;
  [key: string]: unknown;
}

const NOT_FIELDS = new Set<string>([...BUILT_IN_FIELDS, ...SYSTEM_FIELDS, '$key']);
const REF_RE = /^\$([A-Za-z][A-Za-z0-9_-]{0,39})(?:\.(\d{1,3}))?$/;
const ISO_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const PEXELS_RE = /^pexels:/;
const IMAGE_URL_RE =
  /^https:\/\/\S+\.(?:jpe?g|png|webp|gif)(?:\?\S*)?$|^https:\/\/images\.pexels\.com\//i;
const TITLE_FIELDS = ['name', 'title', 'displayName', 'fullName', 'label', 'question', 'text'];
/** A collection a screen uses but nothing describes gets this field, so the schema stays valid. */
const PLACEHOLDER_FIELD = 'title';

/** `useRecords('tasks'`, `useMutation<…>("tasks"`, `useRelated('categories'`: the collection names screens use. */
const HOOK_RE =
  /\buse(Records|LiveQuery|Query|Record|Mutation|Related)\s*(?:<[^>()]*>)?\(\s*(['"`])([a-z][a-z0-9_]*)\2/g;
const MUTATION_VAR_RE =
  /\b(?:const|let|var)\s+(\w+|\{[^}]*\})\s*=\s*useMutation\s*(?:<[^>()]*>)?\(\s*(['"`])([a-z][a-z0-9_]*)\2/g;

type Ref = { key: string; index: number | null };

function refOf(value: unknown): Ref | null {
  if (typeof value !== 'string') return null;
  const match = REF_RE.exec(value);
  return match ? { key: match[1]!, index: match[2] === undefined ? null : Number(match[2]) } : null;
}

/** The end of the bracket group that starts after `start` (the index just past its opening bracket). */
export function groupEnd(source: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]!;
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('({['.includes(ch)) depth += 1;
    else if (')}]'.includes(ch)) {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return source.length;
}

/** One top-level entry of an object literal: its key, the text of its value, and where both start in the source
 * (`valueAt` is the key's offset for a shorthand `{ title }`). */
export interface ObjectEntry {
  key: string;
  value: string;
  keyAt: number;
  valueAt: number;
}

/** The top-level entries of the object literal opening at `open` (`{`): each key and the text of its value. */
export function objectEntries(source: string, open: number): ObjectEntry[] {
  if (source[open] !== '{') return [];
  const end = groupEnd(source, open + 1);
  const body = source.slice(open + 1, end);
  const entries: ObjectEntry[] = [];
  let depth = 0;
  let quote: string | null = null;
  let from = 0;
  const parts: { text: string; at: number }[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('({['.includes(ch)) depth += 1;
    else if (')}]'.includes(ch)) depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push({ text: body.slice(from, i), at: open + 1 + from });
      from = i + 1;
    }
  }
  parts.push({ text: body.slice(from), at: open + 1 + from });
  for (const part of parts) {
    const text = part.text.trim();
    if (!text || text.startsWith('...')) continue;
    const keyed = /^(?:(['"])(\w+)\1|(\w+))\s*(:|$)/.exec(text);
    if (!keyed) continue;
    const key = keyed[2] ?? keyed[3]!;
    const keyAt = part.at + (part.text.length - part.text.trimStart().length);
    if (keyed[4] !== ':') {
      entries.push({ key, value: key, keyAt, valueAt: keyAt });
      continue;
    }
    const rest = text.slice(keyed[0].length);
    entries.push({
      key,
      value: rest.trim(),
      keyAt,
      valueAt: keyAt + keyed[0].length + (rest.length - rest.trimStart().length),
    });
  }
  return entries;
}

/** Whether the object literal opening at `open` spreads another object (`{ ...form, title }`). */
export function spreadsObject(source: string, open: number): boolean {
  if (source[open] !== '{') return false;
  const body = source.slice(open + 1, groupEnd(source, open + 1));
  let depth = 0;
  let quote: string | null = null;
  let start = true;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (start && /\s/.test(ch)) continue;
    if (start && depth === 0 && body.startsWith('...', i)) return true;
    start = false;
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('({['.includes(ch)) depth += 1;
    else if (')}]'.includes(ch)) depth -= 1;
    else if (ch === ',' && depth === 0) start = true;
  }
  return false;
}

/** The first comma at the top level between `from` and `to`, or -1. */
export function firstComma(source: string, from: number, to: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = from; index < to; index += 1) {
    const ch = source[index]!;
    if (quote) {
      if (ch === '\\') index += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('({['.includes(ch)) depth += 1;
    else if (')}]'.includes(ch)) depth -= 1;
    else if (ch === ',' && depth === 0) return index;
  }
  return -1;
}

export function skipSpace(source: string, at: number): number {
  let index = at;
  while (index < source.length && /\s/.test(source[index]!)) index += 1;
  return index;
}

/** What the screens do with each collection: read, write, and the fields their writes, filters and sorts name. */
export interface ScreenUse {
  used: Set<string>;
  written: Set<string>;
  /** collection → field → what the code puts in it (a write's value kind, or null). */
  fields: Map<string, Map<string, (Kind | null)[]>>;
  /** collection → its record page (a page file reading `useRecord('<collection>')` that site.json doesn't list). */
  recordPages: Map<string, { path: string; file: string }>;
  /** collection → the fields a write fills with the signed-in person's account id (`user.id`): a person, never a
   * link to a row (the book club's `suggestedBy: user.id` inferred as a link to members refused every save). */
  accountIds: Map<string, Set<string>>;
}

/** The signed-in person's account id in a write: `user.id`, `auth.user?.id`, `currentUser.id`, `session.user.id`. */
const ACCOUNT_ID_RE =
  /^(?:\(?\s*)?(?:(?:auth|session)\s*\??\.\s*)?(?:user|currentUser|me|viewer|signedIn)\s*\??\.\s*id\b|^auth\s*\??\.\s*id\b/;

const RECORD_HOOK_RE = /\buseRecord\s*(?:<[^>()]*>)?\(\s*(['"`])([a-z][a-z0-9_]*)\1\s*\)/;
/** `'/recipes/' + recipe.slug` or `` `/recipes/${recipe.slug}` ``: where screens link to a record page. */
const SLUG_LINK_RES = [
  /['"`](\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*)\/['"`]\s*\+\s*[\w.?]*\bslug\b/g,
  /`(\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*)\/\$\{\s*[\w.?]*\bslug\s*\}`/g,
];

function listedPageFiles(files: ReadonlyMap<string, string>): Set<string> {
  try {
    const manifest = JSON.parse(files.get('site.json') ?? '{}') as { pages?: { file?: string }[] };
    return new Set((manifest.pages ?? []).map((page) => page.file ?? ''));
  } catch {
    return new Set();
  }
}

function recordPagesOf(
  files: ReadonlyMap<string, string>,
): Map<string, { path: string; file: string }> {
  const listed = listedPageFiles(files);
  const links: string[] = [];
  for (const [path, source] of files) {
    if (!path.startsWith('src/') || !/\.tsx?$/.test(path)) continue;
    for (const pattern of SLUG_LINK_RES) {
      for (const match of source.matchAll(pattern)) links.push(match[1]!);
    }
  }
  const pages = new Map<string, { path: string; file: string }>();
  const used = new Set<string>();
  for (const [file, source] of files) {
    if (!/^src\/pages\/[A-Za-z0-9_-]+\.tsx$/.test(file) || listed.has(file)) continue;
    const collection = RECORD_HOOK_RE.exec(source)?.[2];
    if (!collection || pages.has(collection)) continue;
    const base = collection.replaceAll('_', '-');
    const prefix =
      links.find((link) => link.split('/').pop() === base) ??
      links.find((link) => link.includes(base.replace(/s$/, ''))) ??
      `/${base}`;
    const path = `${prefix}/:slug`;
    if (used.has(path)) continue;
    used.add(path);
    pages.set(collection, { path, file });
  }
  return pages;
}

export function screenUse(files: ReadonlyMap<string, string>): ScreenUse {
  const use: ScreenUse = {
    used: new Set(),
    written: new Set(),
    fields: new Map(),
    recordPages: recordPagesOf(files),
    accountIds: new Map(),
  };
  const addField = (collection: string, field: string, kind: Kind | null) => {
    if (NOT_FIELDS.has(field) || !FIELD_NAME_RE.test(field)) return;
    const fields = use.fields.get(collection) ?? new Map<string, (Kind | null)[]>();
    use.fields.set(collection, fields);
    fields.set(field, [...(fields.get(field) ?? []), kind]);
  };
  for (const [path, source] of files) {
    if (!path.startsWith('src/') || !/\.tsx?$/.test(path)) continue;
    for (const match of source.matchAll(HOOK_RE)) {
      const collection = match[3]!;
      use.used.add(collection);
      if (match[1] === 'Mutation') use.written.add(collection);
      if (!['Records', 'LiveQuery', 'Query'].includes(match[1]!)) continue;
      // The options object: `where` keys and the `sort` field.
      const after = skipSpace(source, match.index + match[0].length);
      if (source[after] !== ',') continue;
      const open = skipSpace(source, after + 1);
      for (const entry of objectEntries(source, open)) {
        if (entry.key === 'where' && entry.value.startsWith('{')) {
          const at = source.indexOf(entry.value, open);
          for (const where of objectEntries(source, at)) addField(collection, where.key, null);
        } else if (entry.key === 'sort') {
          const sort = /^['"`]-?(\w+)['"`]$/.exec(entry.value);
          if (sort) addField(collection, sort[1]!, null);
        }
      }
    }
    // Writes: `const send = useMutation('messages')` then `send.create({ … })` / `send.update(id, { … })`, or the
    // destructured `const { create } = useMutation('messages')` then `create({ … })`.
    for (const match of source.matchAll(MUTATION_VAR_RE)) {
      const collection = match[3]!;
      const binding = match[1]!;
      const calls = binding.startsWith('{')
        ? binding
            .slice(1, -1)
            .split(',')
            .map((part) => part.split(':').map((name) => name.trim()))
            .filter(([method]) => method === 'create' || method === 'update')
            .map(([method, name]) => ({ name: name ?? method!, method: method! }))
        : [
            { name: `${binding}.create`, method: 'create' },
            { name: `${binding}.update`, method: 'update' },
          ];
      for (const call of calls) {
        const pattern = new RegExp(
          `(?:^|[^\\w.])${call.name.replace('.', '\\s*\\.\\s*')}\\s*\\(`,
          'g',
        );
        for (const found of source.matchAll(pattern)) {
          let at = skipSpace(source, found.index + found[0].length);
          if (call.method === 'update') {
            // The values come after the id: past the first top-level comma.
            const comma = firstComma(source, at, groupEnd(source, at));
            if (comma < 0) continue;
            at = skipSpace(source, comma + 1);
          }
          for (const entry of objectEntries(source, at)) {
            addField(collection, entry.key, kindFromUse(`: ${entry.value}`, true));
            if (ACCOUNT_ID_RE.test(entry.value.trim())) {
              const fields = use.accountIds.get(collection) ?? new Set<string>();
              use.accountIds.set(collection, fields.add(entry.key));
            }
          }
        }
      }
    }
  }
  return use;
}

/** The schema field for a seed field's values. `rowCollection` names the collection of a row key (not a person). */
function fieldFor(
  name: string,
  values: readonly unknown[],
  people: ReadonlySet<string>,
  rowCollection: (key: string) => string | null,
): FieldJson {
  const present = values.filter((value) => value !== null && value !== undefined);
  const label = labelOf(name);
  if (present.length === 0) {
    return { type: inferFieldType(name), label };
  }
  /** One collection every ref names a row of (no person), or null. */
  const linkTarget = (items: readonly unknown[]): string | null => {
    const targets = new Set<string>();
    for (const item of items) {
      const ref = refOf(item);
      if (!ref) return null;
      if (ref.index !== null) {
        targets.add(ref.key);
        continue;
      }
      const target = people.has(ref.key) ? null : rowCollection(ref.key);
      if (!target) return null;
      targets.add(target);
    }
    return targets.size === 1 ? [...targets][0]! : null;
  };
  if (present.every((value) => Array.isArray(value))) {
    const items = (present as unknown[][]).flat();
    const to = items.length > 0 ? linkTarget(items) : null;
    if (to) return { type: 'relation', to, many: true, label };
    if (
      items.length > 0 &&
      items.every(
        (item) => typeof item === 'string' && (PEXELS_RE.test(item) || IMAGE_URL_RE.test(item)),
      )
    ) {
      return { type: 'images', label };
    }
    return { type: 'json', label };
  }
  if (present.every((value): value is string => typeof value === 'string')) {
    const strings = present;
    if (strings.some((value) => refOf(value))) {
      const to = linkTarget(strings);
      return to ? { type: 'relation', to, label } : { type: 'text', label };
    }
    if (strings.every((value) => PEXELS_RE.test(value) || IMAGE_URL_RE.test(value))) {
      return { type: 'image', label };
    }
    if (strings.every((value) => ISO_DATE_TIME_RE.test(value))) return { type: 'datetime', label };
    if (strings.every((value) => ISO_DATE_RE.test(value))) return { type: 'date', label };
    if (strings.every((value) => TIME_RE.test(value))) return { type: 'time', label };
    const long = strings.some((value) => value.length > 160 || value.includes('\n'));
    return { type: long ? 'longText' : inferFieldType(name, ['text']), label };
  }
  if (present.every((value) => typeof value === 'number')) return { type: 'number', label };
  if (present.every((value) => typeof value === 'boolean')) return { type: 'boolean', label };
  return { type: 'json', label };
}

/** The schema the seed and the screens describe (no rules, no access: sample mode). */
export function inferSchema(
  seed: AppSeed,
  files: ReadonlyMap<string, string>,
  notes: string[] = [],
): SchemaJson {
  const people = new Set(seedPeople(seed, null).map((person) => person.key));
  const rowCollections = new Map<string, string>();
  for (const [collection, rows] of Object.entries(seed)) {
    for (const row of rows) {
      if (typeof row.$key === 'string' && !rowCollections.has(row.$key)) {
        rowCollections.set(row.$key, collection);
      }
    }
  }
  const screens = screenUse(files);
  const collections: Record<string, CollectionJson> = {};
  const names = [...new Set([...Object.keys(seed), ...screens.used])];
  for (const name of names) {
    if (!COLLECTION_NAME_RE.test(name)) {
      notes.push(
        `${name} isn't a collection name (lowercase letters, digits and _), so it was left out`,
      );
      continue;
    }
    if (Object.keys(collections).length >= MAX_COLLECTIONS) break;
    const rows = seed[name] ?? [];
    const values = new Map<string, unknown[]>();
    let person = false;
    for (const row of rows) {
      const own = typeof row.$key === 'string' ? row.$key : null;
      for (const [field, value] of Object.entries(row)) {
        if (field === 'createdBy') {
          person = true;
          continue;
        }
        if (NOT_FIELDS.has(field)) continue;
        if (!FIELD_NAME_RE.test(field)) {
          notes.push(
            `${APP_SEED_PATH}: ${name}.${field} isn't a camelCase field name, so it was left out`,
          );
          continue;
        }
        values.set(field, [...(values.get(field) ?? []), value]);
        for (const item of Array.isArray(value) ? value : [value]) {
          const ref = refOf(item);
          if (ref && ref.index === null && (people.has(ref.key) || ref.key === own)) person = true;
        }
      }
    }
    const fields: Record<string, FieldJson> = {};
    for (const [field, list] of values) {
      if (Object.keys(fields).length >= MAX_FIELDS) break;
      fields[field] = fieldFor(field, list, people, (key) => rowCollections.get(key) ?? null);
    }
    for (const [field, kinds] of screens.fields.get(name) ?? []) {
      if (!(field in fields) && Object.keys(fields).length < MAX_FIELDS) {
        fields[field] = { type: inferFieldType(field, kinds), label: labelOf(field) };
      }
    }
    const accountIds = screens.accountIds.get(name);
    for (const field of accountIds ?? []) {
      if (fields[field]?.type === 'relation')
        fields[field] = { type: 'text', label: labelOf(field) };
    }
    if (accountIds?.size) person = true;
    if (Object.keys(fields).length === 0) {
      fields[PLACEHOLDER_FIELD] = { type: 'text', label: 'Title' };
    }
    const titleField = TITLE_FIELDS.find((field) => fields[field]?.type === 'text');
    // A screen reading `useRecord('recipes')` is the collection's record page: `/recipes/:slug` (or the address the
    // screens link to), with a slug made from its title.
    const recordPage = screens.recordPages.get(name);
    if (recordPage && !Object.values(fields).some((field) => field.type === 'slug')) {
      if (fields.slug) delete fields.slug;
      fields.slug = { type: 'slug', ...(titleField ? { from: titleField } : {}), label: 'Slug' };
    }
    collections[name] = {
      label: labelOf(name.replaceAll('_', ' ')),
      kind: person || screens.written.has(name) ? 'user-data' : 'content',
      ...(titleField ? { titleField } : {}),
      fields,
      ...(recordPage ? { pages: recordPage } : {}),
    };
  }
  for (const collection of Object.values(collections)) {
    for (const [field, value] of Object.entries(collection.fields ?? {})) {
      if (value.type === 'relation' && (!value.to || !collections[value.to])) {
        collection.fields![field] = { type: value.many ? 'json' : 'text', label: value.label };
      }
    }
  }
  return { version: APP_SCHEMA_VERSION, collections };
}

function parseSchema(text: string | undefined): SchemaJson | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as SchemaJson)
      : null;
  } catch {
    return null;
  }
}

/** `inferred` merged into `base` (what's there wins); rules and access taken out of `base`. */
export function mergeSampleSchema(
  base: SchemaJson | null,
  inferred: SchemaJson,
  notes: string[] = [],
  /** collection → fields the screens fill with the signed-in person's id: a link there becomes a person id. */
  accountIds: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): SchemaJson {
  const merged: SchemaJson = {
    ...base,
    version: APP_SCHEMA_VERSION,
    collections: { ...base?.collections },
  };
  const collections = merged.collections!;
  let stripped = false;
  for (const [name, collection] of Object.entries(collections)) {
    if (!collection || typeof collection !== 'object') continue;
    const { rules, access, ...rest } = collection;
    const fields = Object.fromEntries(
      Object.entries(collection.fields ?? {}).map(([field, value]) => {
        if (!value || typeof value !== 'object') return [field, value];
        const { read, write, ...kept } = value;
        if (read !== undefined || write !== undefined) stripped = true;
        return [field, kept];
      }),
    ) as Record<string, FieldJson>;
    if ((rules && Object.keys(rules).length > 0) || access !== undefined) stripped = true;
    collections[name] = { ...rest, fields };
  }
  if (stripped) {
    notes.push(
      `${APP_SCHEMA_PATH}: rules and access were taken out. The app runs on sample data, so the preview has no access rules; who can see what is set up when the owner makes it real.`,
    );
  }
  for (const [name, collection] of Object.entries(inferred.collections ?? {})) {
    const existing = collections[name];
    if (!existing) {
      if (Object.keys(collections).length < MAX_COLLECTIONS) collections[name] = collection;
      continue;
    }
    const fields = { ...existing.fields };
    for (const field of accountIds.get(name) ?? []) {
      const current = fields[field];
      if (current?.type === 'relation') {
        fields[field] = { type: 'text', label: current.label ?? labelOf(field) };
        notes.push(
          `${APP_SCHEMA_PATH}: ${name}.${field} holds the signed-in person's id (user.id), so it's a person id now, not a link to ${current.to ?? 'another list'}`,
        );
      }
    }
    for (const [field, value] of Object.entries(collection.fields ?? {})) {
      if (field === PLACEHOLDER_FIELD && Object.keys(fields).length > 0) continue;
      if (!(field in fields) && Object.keys(fields).length < MAX_FIELDS) fields[field] = value;
    }
    collections[name] = {
      ...existing,
      // Visitor data never goes back to content: rows people made would stop showing.
      kind:
        existing.kind === 'user-data' || collection.kind === 'user-data'
          ? 'user-data'
          : existing.kind,
      ...(existing.titleField || !collection.titleField
        ? {}
        : { titleField: collection.titleField }),
      fields,
    };
  }
  return merged;
}

/**
 * K1: in sample mode, `app/schema.json` worked out from the seed and the screens, merged into the one there, written
 * into `files` when it changed. Returns the paths it changed (the schema, or none). Never touches a locked schema.
 */
export function applySampleSchema(
  files: Map<string, string>,
  isLocked: (path: string) => boolean = () => false,
  notes: string[] = [],
): string[] {
  if (!isSampleMode(files) || isLocked(APP_SCHEMA_PATH)) return [];
  const { seed } = parseSeed(files.get(APP_SEED_PATH));
  const current = files.get(APP_SCHEMA_PATH);
  const inferred = inferSchema(seed, files, notes);
  const merged = mergeSampleSchema(
    parseSchema(current),
    inferred,
    notes,
    screenUse(files).accountIds,
  );
  if (Object.keys(merged.collections ?? {}).length === 0) return [];
  const text = `${JSON.stringify(merged, null, 2)}\n`;
  if (current !== undefined && JSON.stringify(parseSchema(current)) === JSON.stringify(merged))
    return [];
  files.set(APP_SCHEMA_PATH, text);
  return [APP_SCHEMA_PATH];
}
