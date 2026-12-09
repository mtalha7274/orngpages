import type { CodeDiagnostic } from '@repo/shared';
import {
  APP_SCHEMA_PATH,
  FIELD_NAME_RE,
  isSampleMode,
  MAX_FIELDS,
  SYSTEM_FIELDS,
} from '@repo/shared/app';
import { formatCode } from './convert/format';

/**
 * BUILD-REVIEW J2: the app's schema follows the pages. When the type check says a page reads or writes a field its
 * collection doesn't have, the page is renamed to the field it meant (a known alias, or a name at most two letters
 * off), or the field is added to `app/schema.json` with a type guessed from its name and use, all in the same save.
 * Only collections this write changed are touched, so a typo in an unrelated edit can't grow an owner's schema. Every
 * change is reported, so the model and the finish pass know.
 */

export interface SchemaFix {
  /** `retyped` and `option` (app-values.ts `followWrites`): a field this write defined, changed to take what a page
   * saves in it (a link fed `user.id` became a person id; a select got the value as an option). */
  kind: 'renamed' | 'added' | 'retyped' | 'option';
  collection: string;
  /** The schema's field: the one a page was renamed to, or the one added. */
  field: string;
  /** Renamed: the name the page used. */
  from?: string;
  /** Added: the field's type. */
  type?: string;
  /** Renamed: the files changed. */
  files?: string[];
  /** The line the model hears (retyped, option). */
  note?: string;
}

interface Missing {
  collection: string;
  name: string;
  file: string;
  line: number;
  column: number;
  /** An object key (`create({ body })`), not a property read. */
  key: boolean;
}

/** Field names that mean the same thing; a page using one where the schema has another is renamed. */
const ALIASES: readonly (readonly string[])[] = [
  ['text', 'body', 'content', 'message', 'msg'],
  ['photo', 'image', 'avatar', 'picture', 'imageUrl', 'photoUrl', 'avatarUrl', 'pictureUrl', 'img'],
  ['photos', 'images', 'pictures', 'gallery'],
  ['fromId', 'fromUserId', 'senderId', 'userId', 'authorId', 'memberId'],
  ['toId', 'toUserId', 'recipientId', 'receiverId', 'targetId', 'likedId', 'likedUserId'],
  ['name', 'displayName', 'fullName'],
  ['bio', 'about', 'description', 'summary'],
  ['city', 'location'],
  ['interests', 'tags', 'hobbies'],
];

/** Every record has these; J1 makes them visible. Never added as fields (the schema refuses them). */
const BUILT_IN = new Set<string>([...SYSTEM_FIELDS, 'createdBy']);

const typeNameOf = (collection: string): string =>
  collection
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

const PROPERTY_RE = /^Property '(\w+)' does not exist on type '(\w+)'/;
const KEY_RE = /'(\w+)' does not exist in type 'Record(?:Input|Of)<"(\w+)">'/;

function missingFields(
  diagnostics: readonly CodeDiagnostic[],
  collections: ReadonlySet<string>,
): Missing[] {
  const byType = new Map([...collections].map((name) => [typeNameOf(name), name]));
  const found: Missing[] = [];
  for (const diagnostic of diagnostics) {
    if (!diagnostic.file || !diagnostic.line || !diagnostic.column) {
      continue;
    }
    const property = PROPERTY_RE.exec(diagnostic.message);
    const key = property ? null : KEY_RE.exec(diagnostic.message);
    const collection = property ? byType.get(property[2]!) : key?.[2];
    const name = property?.[1] ?? key?.[1];
    if (collection && name && collections.has(collection)) {
      found.push({
        collection,
        name,
        file: diagnostic.file,
        line: diagnostic.line,
        column: diagnostic.column,
        key: Boolean(key),
      });
    }
  }
  return found;
}

export type Kind = 'list' | 'number' | 'boolean' | 'text' | 'datetime';

/** What the code does with the value, read from the text right after the name (or an object key's value). */
export function kindFromUse(rest: string, key: boolean): Kind | null {
  if (key) {
    const value = rest.replace(/^\s*:\s*/, '');
    if (!rest.trimStart().startsWith(':')) {
      return null;
    }
    if (/^(?:true|false)\b/.test(value)) {
      return 'boolean';
    }
    if (/^-?\d/.test(value) || value.startsWith('Date.now()')) {
      return 'number';
    }
    if (/^new Date\([^)]*\)\.toISOString\(\)/.test(value)) {
      return 'datetime';
    }
    if (value.startsWith('[')) {
      return 'list';
    }
    return /^['"`]/.test(value) ? 'text' : null;
  }
  const after = rest.replace(/^[?!]/, '');
  if (/^\??\.(?:map|filter|forEach|join|some|every|find|flatMap|reduce)\(/.test(after)) {
    return 'list';
  }
  if (/^\[\d/.test(after) || /^\?\.\[\d/.test(after)) {
    return 'list';
  }
  if (/^\??\.toFixed\(/.test(after) || /^\s*[-*/%]\s*[\d(\w]/.test(after)) {
    return 'number';
  }
  if (
    /^\??\.(?:split|trim|toLowerCase|toUpperCase|startsWith|endsWith|charAt|padStart)\(/.test(after)
  ) {
    return 'text';
  }
  return null;
}

const IMAGE_RE =
  /^(?:photo|image|avatar|picture|cover|thumbnail|logo|banner|img)(?:Url)?$|(?:Photo|Image|Avatar|Picture)(?:Url)?$/;
const IMAGES_RE = /^(?:photos|images|pictures|gallery)$|(?:Photos|Images|Pictures)$/;
const BOOLEAN_NAMES = new Set([
  'read',
  'seen',
  'done',
  'completed',
  'active',
  'archived',
  'liked',
  'matched',
  'verified',
  'online',
  'published',
  'featured',
  'pinned',
  'approved',
  'correct',
]);
const NUMBER_NAMES = new Set([
  'age',
  'count',
  'price',
  'amount',
  'rating',
  'score',
  'total',
  'quantity',
  'qty',
  'weight',
  'height',
  'distance',
  'duration',
  'minutes',
  'seconds',
  'hours',
  'level',
  'rank',
  'streak',
  'points',
  'lat',
  'lng',
  'latitude',
  'longitude',
  'budget',
  'calories',
  'reps',
  'sets',
  'votes',
  'stars',
  'year',
]);
const LONG_TEXT_NAMES = new Set([
  'bio',
  'about',
  'description',
  'body',
  'content',
  'notes',
  'message',
  'text',
  'summary',
  'details',
  'story',
  'comment',
]);
const LIST_NAMES = new Set([
  'tags',
  'interests',
  'hobbies',
  'skills',
  'items',
  'options',
  'answers',
  'choices',
  'labels',
  'categories',
  'ingredients',
  'steps',
]);

/** The schema type for a new field: its use first (a list, a number), then its name, else text. */
export function inferFieldType(name: string, uses: readonly (Kind | null)[] = []): string {
  const use = uses.find((kind) => kind !== null) ?? null;
  const imageName = IMAGE_RE.test(name);
  const imagesName = IMAGES_RE.test(name);
  if (use === 'list') {
    return imagesName || imageName ? 'images' : 'json';
  }
  if (use === 'number' || use === 'boolean' || use === 'datetime') {
    return use;
  }
  if (imagesName) {
    return 'images';
  }
  if (imageName) {
    return 'image';
  }
  if (use === 'text') {
    return LONG_TEXT_NAMES.has(name) ? 'longText' : 'text';
  }
  if (/^(?:is|has|can|should|was)[A-Z]/.test(name) || BOOLEAN_NAMES.has(name)) {
    return 'boolean';
  }
  if (
    /(?:At|Date|On)$/.test(name) ||
    ['date', 'birthday', 'dob', 'deadline', 'timestamp', 'when'].includes(name)
  ) {
    return 'datetime';
  }
  if (
    NUMBER_NAMES.has(name) ||
    /(?:Count|Total|Score|Rating|Price|Amount|Minutes|Seconds|Hours|Points|Age)$/.test(name)
  ) {
    return 'number';
  }
  if (name.endsWith('Ids') || LIST_NAMES.has(name)) {
    return 'json';
  }
  return LONG_TEXT_NAMES.has(name) ? 'longText' : 'text';
}

/** The kind of value a schema field holds, to tell whether a rename keeps the code's use valid. */
function fieldKind(field: { type: string; many?: boolean }): Kind | 'any' {
  switch (field.type) {
    case 'images':
    case 'multiSelect':
      return 'list';
    case 'relation':
      return field.many ? 'list' : 'text';
    case 'integer':
    case 'number':
    case 'money':
    case 'stock':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'json':
      return 'any';
    case 'date':
    case 'datetime':
      return 'datetime';
    default:
      return 'text';
  }
}

function distance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const row = Array.from({ length: y.length + 1 }, (_, index) => index);
  for (let i = 1; i <= x.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= y.length; j += 1) {
      const kept = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (x[i - 1] === y[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[y.length]!;
}

/** The field a page meant: one alias the collection has, else the one name at most two letters off. Never a field the
 * same files already use by its own name (`aId` and `bId` are two fields, not a typo). */
function renameTarget(
  name: string,
  fields: Record<string, { type: string; many?: boolean }>,
  used: (field: string) => boolean,
  uses: readonly (Kind | null)[],
): string | null {
  const use = uses.find((kind) => kind !== null) ?? null;
  const fits = (field: string) => {
    if (used(field)) {
      return false;
    }
    const kind = fieldKind(fields[field]!);
    return (
      use === null || kind === 'any' || kind === use || (use === 'text' && kind === 'datetime')
    );
  };
  const group = ALIASES.find((names) => names.includes(name));
  const aliases = group ? group.filter((field) => field !== name && field in fields) : [];
  if (aliases.length === 1) {
    return fits(aliases[0]!) ? aliases[0]! : null;
  }
  if (aliases.length > 1 || name.length < 4) {
    return null;
  }
  const scored = Object.keys(fields)
    .filter((field) => field.length >= 3)
    .map((field) => ({ field, score: distance(name, field) }))
    .filter((entry) => entry.score <= 2)
    .toSorted((a, b) => a.score - b.score);
  if (scored.length === 0 || (scored.length > 1 && scored[1]!.score === scored[0]!.score)) {
    return null;
  }
  return fits(scored[0]!.field) ? scored[0]!.field : null;
}

function offsetOf(source: string, line: number, column: number): number {
  let offset = 0;
  for (let index = 1; index < line; index += 1) {
    const next = source.indexOf('\n', offset);
    if (next === -1) {
      return -1;
    }
    offset = next + 1;
  }
  return offset + column - 1;
}

/** Renames the identifier at each offset (from the end, so earlier offsets stay right). A shorthand (`{ body }`,
 * `const { body } = m`) keeps its variable: `{ text: body }`. */
function renameAt(source: string, at: { offset: number; from: string; to: string }[]): string {
  let out = source;
  for (const { offset, from, to } of at.toSorted((a, b) => b.offset - a.offset)) {
    if (out.slice(offset, offset + from.length) !== from) {
      continue;
    }
    const before = out.slice(0, offset).trimEnd();
    const after = out.slice(offset + from.length).trimStart();
    const shorthand = /[{,]$/.test(before) && /^(?:[,}=]|$)/.test(after);
    const access = /\??\.$/.test(before);
    const keyed = /[{,]$/.test(before) && after.startsWith(':');
    if (!shorthand && !access && !keyed) {
      continue;
    }
    out = `${out.slice(0, offset)}${shorthand ? `${to}: ${from}` : to}${out.slice(offset + from.length)}`;
  }
  return out;
}

interface SchemaJson {
  collections?: Record<string, { fields?: Record<string, { type: string; many?: boolean }> }>;
}

function parseSchema(text: string | undefined): SchemaJson | null {
  if (text === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as SchemaJson;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Collections whose definition this write added or changed. */
function writtenCollections(before: SchemaJson | null, after: SchemaJson): Set<string> {
  const written = new Set<string>();
  for (const [name, collection] of Object.entries(after.collections ?? {})) {
    if (JSON.stringify(collection) !== JSON.stringify(before?.collections?.[name])) {
      written.add(name);
    }
  }
  return written;
}

export const labelOf = (name: string): string => {
  const words = name.replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`.slice(0, 60);
};

export interface SchemaFollowResult {
  /** The files with the fixes applied; the same map when nothing changed. */
  files: Map<string, string>;
  fixes: SchemaFix[];
}

/**
 * The fixes for `diagnostics` (the build's type warnings), applied to a copy of `files`. `current` is the saved
 * project, so only collections this write changed are touched. Locked files are never changed.
 */
export async function followSchema(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
  diagnostics: readonly CodeDiagnostic[],
  isLocked: (path: string) => boolean = () => false,
): Promise<SchemaFollowResult> {
  const unchanged = { files: new Map(files), fixes: [] };
  const schema = parseSchema(files.get(APP_SCHEMA_PATH));
  if (!schema?.collections || isLocked(APP_SCHEMA_PATH)) {
    return unchanged;
  }
  // K1: in sample mode the schema is code's, worked out from the seed and the screens, so it follows every screen.
  const written = isSampleMode(files)
    ? new Set(Object.keys(schema.collections))
    : writtenCollections(parseSchema(current.get(APP_SCHEMA_PATH)), schema);
  // WRITE CHECK: a key a page saves (`create({ note })`) is followed in every collection: the API refuses a save with
  // a field the collection lacks, so leaving it was a refusal on every save. A property read stays limited to the
  // collections this write changed, so a typo in an unrelated edit can't grow an owner's schema.
  const missing = missingFields(diagnostics, new Set(Object.keys(schema.collections))).filter(
    (entry) =>
      (entry.key || written.has(entry.collection)) &&
      !BUILT_IN.has(entry.name) &&
      !isLocked(entry.file),
  );
  if (missing.length === 0) {
    return unchanged;
  }
  const next = new Map(files);
  const fixes: SchemaFix[] = [];
  const renames = new Map<string, { offset: number; from: string; to: string }[]>();
  let schemaChanged = false;
  const groups = new Map<string, Missing[]>();
  for (const entry of missing) {
    const key = `${entry.collection}.${entry.name}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  for (const entries of groups.values()) {
    const { collection, name } = entries[0]!;
    const fields = schema.collections[collection]!.fields ?? {};
    if (name in fields) {
      // A private field (hidden, personal): pages can't read it, and that's on purpose.
      continue;
    }
    const uses = entries.map((entry) => {
      const source = files.get(entry.file) ?? '';
      const offset = offsetOf(source, entry.line, entry.column);
      return offset < 0
        ? null
        : kindFromUse(source.slice(offset + name.length, offset + name.length + 60), entry.key);
    });
    const sources = [...new Set(entries.map((entry) => entry.file))].map(
      (path) => files.get(path) ?? '',
    );
    const used = (field: string) => {
      // Read as a property (`m.aId`); an object key (`body: message.text`) may belong to anything.
      const pattern = new RegExp(`\\.${field}\\b`);
      return sources.some((source) => pattern.test(source));
    };
    const target = renameTarget(name, fields, used, uses);
    if (target) {
      for (const entry of entries) {
        const source = files.get(entry.file) ?? '';
        const offset = offsetOf(source, entry.line, entry.column);
        if (offset >= 0) {
          renames.set(entry.file, [
            ...(renames.get(entry.file) ?? []),
            { offset, from: name, to: target },
          ]);
        }
      }
      fixes.push({
        kind: 'renamed',
        collection,
        field: target,
        from: name,
        files: [...new Set(entries.map((entry) => entry.file))],
      });
      continue;
    }
    if (!FIELD_NAME_RE.test(name) || Object.keys(fields).length >= MAX_FIELDS) {
      continue;
    }
    const type = inferFieldType(name, uses);
    fields[name] = { type, label: labelOf(name) } as { type: string };
    schema.collections[collection]!.fields = fields;
    schemaChanged = true;
    fixes.push({ kind: 'added', collection, field: name, type });
  }
  for (const [path, at] of renames) {
    const renamed = renameAt(next.get(path) ?? '', at);
    next.set(path, renamed);
  }
  if (schemaChanged) {
    next.set(APP_SCHEMA_PATH, await formatCode(JSON.stringify(schema, null, 2), APP_SCHEMA_PATH));
  }
  return fixes.length > 0 ? { files: next, fixes } : unchanged;
}

/** One line per fix, for the tool result. */
export function describeSchemaFixes(fixes: readonly SchemaFix[]): string[] {
  return fixes.map((fix) =>
    fix.note
      ? fix.note
      : fix.kind === 'renamed'
        ? `${fix.files?.join(', ')}: ${fix.from} is now ${fix.field} (the ${fix.collection} field it meant).`
        : `app/schema.json: added ${fix.field} (${fix.type}) to ${fix.collection}, because a page uses it.`,
  );
}
