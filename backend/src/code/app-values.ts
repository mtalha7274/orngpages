import type { CodeDiagnostic } from '@repo/shared';
import {
  APP_SCHEMA_PATH,
  APP_SCHEMA_VERSION,
  type AppField,
  BUILT_IN_FIELDS,
  COLLECTION_NAME_RE,
  isPrivateField,
  isSampleMode,
  MAX_COLLECTIONS,
} from '@repo/shared/app';
import { formatCode } from './convert/format';
import { lenientJson } from './json-fixes';
import {
  firstComma,
  objectEntries,
  type ObjectEntry,
  screenUse,
  skipSpace,
  spreadsObject,
} from './sample-schema';
import { inferFieldType, labelOf, type SchemaFix } from './schema-follow';

/**
 * BUILD-REVIEW (J12 mistakes `select-wrong-case` and `relation-by-name`): values a page writes that the types can't
 * catch, because a record input takes any string for a select (form state is a plain string) and a relation is an id
 * (a string). The API refuses both at runtime, so:
 * - a select value that matches an option but for its case or separators (`'normal'` for "Normal", `'in_progress'`
 *   for "In progress") is fixed in the page (`fixSelectValues`, in the autofix, with a note);
 * - a select value that matches no option, a relation set to a name instead of a record id, and a list query that
 *   filters or sorts on a field the API can't use (`where: { userId }`, `sort: '-date'`), are build warnings
 *   (`appValueWarnings`), so the finish pass fixes them.
 */

interface FieldShape {
  type?: string;
  options?: unknown;
  to?: string;
  many?: boolean;
  hidden?: boolean;
  personal?: boolean;
  read?: string;
  required?: boolean;
  readonly?: boolean;
  default?: unknown;
  label?: string;
}

interface SchemaShape {
  collections?: Record<
    string,
    {
      kind?: string;
      fields?: Record<string, FieldShape>;
      rules?: Partial<Record<string, string>>;
      access?: unknown;
      actionAccess?: unknown;
      label?: string;
      titleField?: string;
    }
  >;
}

interface ActionsShape {
  actions?: Record<string, { input?: Record<string, unknown> } | undefined>;
}

interface Index {
  /** Select field name → each collection's options for it. */
  selects: Map<string, { collection: string; options: string[] }[]>;
  /** Single relation field name → the collections it points at. */
  relations: Map<string, Set<string>>;
}

function indexOf(schema: SchemaShape | null | undefined): Index {
  const index: Index = { selects: new Map(), relations: new Map() };
  for (const [collection, definition] of Object.entries(schema?.collections ?? {})) {
    for (const [name, field] of Object.entries(definition?.fields ?? {})) {
      if (field?.type === 'select' && Array.isArray(field.options)) {
        const options = field.options.filter(
          (option): option is string => typeof option === 'string',
        );
        index.selects.set(name, [...(index.selects.get(name) ?? []), { collection, options }]);
      } else if (field?.type === 'relation' && !field.many && typeof field.to === 'string') {
        index.relations.set(name, (index.relations.get(name) ?? new Set()).add(field.to));
      }
    }
  }
  return index;
}

const normalized = (value: string) => value.toLowerCase().replaceAll(/[\s_-]+/g, '');

/** The one option `value` means when only its case or separators differ, else null (none, or two that disagree). */
function optionFor(value: string, lists: readonly { options: string[] }[]): string | null {
  if (lists.some((list) => list.options.includes(value))) {
    return null;
  }
  const matches = new Set(
    lists.flatMap((list) =>
      list.options.filter((option) => normalized(option) === normalized(value)),
    ),
  );
  return matches.size === 1 ? [...matches][0]! : null;
}

const CODE_RE = /\.tsx?$/;
/** Object keys set to a string literal (`priority: 'normal'`) and comparisons on a property (`.priority === 'x'`). */
const KEY_VALUE_RE = /([{,]\s*)(\w+)(\s*:\s*)(['"])([^'"\n]*)\4/g;
const COMPARE_RE = /(\.(\w+)\s*[!=]==?\s*)(['"])([^'"\n]*)\3/g;
/** A record write: `create(`, `update(`, `mutate(`… (useMutation, useAction). */
const WRITE_CALL_RE = /\b(?:create|update|mutate|run|save|add)\w*\s*\(/g;

/** Where the bracket group that starts right after `start` ends: the index of its closing `)`, `}` or `]`. */
function groupEnd(source: string, start: number): number {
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

/** The text spans of the arguments of record writes in `source`. */
function writeSpans(source: string): [number, number][] {
  return [...source.matchAll(WRITE_CALL_RE)].map((match) => {
    const start = match.index + match[0].length;
    return [start, groupEnd(source, start)];
  });
}

/** A list read with a literal collection and options: `useRecords('workouts', { … })`. */
const QUERY_CALL_RE = /\buse(?:Records|LiveQuery|Query)\s*\(\s*(['"])(\w+)\1\s*,\s*\{/g;

/** The fields a list read may filter (`where`) or sort on, as the runtime allows them (runtime-data.service.ts). */
function queryFields(fields: Record<string, FieldShape>): { where: string[]; sort: string[] } {
  const usable = Object.entries(fields)
    .filter(([, field]) => !isPrivateField(field as AppField) && !field.read)
    .map(([name]) => name);
  return {
    where: [...new Set(['id', 'createdBy', ...usable])],
    sort: [...new Set(['createdAt', 'updatedAt', 'id', ...usable])],
  };
}

function queryWarnings(
  path: string,
  source: string,
  collections: NonNullable<SchemaShape['collections']>,
): CodeDiagnostic[] {
  const warnings: CodeDiagnostic[] = [];
  for (const match of source.matchAll(QUERY_CALL_RE)) {
    const collection = match[2]!;
    const fields = collections[collection]?.fields;
    if (!fields) continue;
    const open = match.index + match[0].length;
    const options = source.slice(open, groupEnd(source, open));
    const usable = queryFields(fields);
    const line = lineAt(source, match.index);
    const where = /\bwhere\s*:\s*\{/.exec(options);
    if (where) {
      const start = where.index + where[0].length;
      const object = options.slice(start, groupEnd(options, start));
      for (const [, key] of object.matchAll(/(?:^|[{,])\s*(\w+)\s*(?=[:,}]|$)/g)) {
        if (!usable.where.includes(key!)) {
          warnings.push({
            file: path,
            line,
            column: null,
            message: `useRecords('${collection}') can't filter on ${key}: the API answers 400. Filters work on ${usable.where.join(', ')}.`,
          });
        }
      }
    }
    const sort = /\bsort\s*:\s*(['"])-?(\w+)\1/.exec(options);
    if (sort && !usable.sort.includes(sort[2]!)) {
      warnings.push({
        file: path,
        line,
        column: null,
        message: `useRecords('${collection}') can't sort by ${sort[2]}: the API answers 400. Sort by ${usable.sort.join(', ')} ('-' first for newest or largest first).`,
      });
    }
  }
  return warnings;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function schemaOf(files: ReadonlyMap<string, string>): SchemaShape | null {
  return (lenientJson(files.get(APP_SCHEMA_PATH) ?? '')?.value as SchemaShape | undefined) ?? null;
}

/** Select values in the changed pages put in the option's own case. Returns the paths changed; `notes` gets one line. */
export function fixSelectValues(
  files: Map<string, string>,
  paths: readonly string[],
  notes: string[] = [],
): string[] {
  const { selects } = indexOf(schemaOf(files));
  if (selects.size === 0) {
    return [];
  }
  const fixed: string[] = [];
  const said = new Set<string>();
  for (const path of paths) {
    const source = files.get(path);
    if (source === undefined || !CODE_RE.test(path)) {
      continue;
    }
    const fix = (field: string, value: string): string | null => {
      const lists = selects.get(field);
      const option = lists ? optionFor(value, lists) : null;
      if (option) {
        said.add(`${field} '${value}' is now '${option}'`);
      }
      return option;
    };
    const after = source
      .replace(
        KEY_VALUE_RE,
        (all, before: string, key: string, colon: string, quote: string, value: string) => {
          const option = fix(key, value);
          return option ? `${before}${key}${colon}${quote}${option}${quote}` : all;
        },
      )
      .replace(COMPARE_RE, (all, left: string, key: string, quote: string, value: string) => {
        const option = fix(key, value);
        return option ? `${left}${quote}${option}${quote}` : all;
      });
    if (after !== source) {
      files.set(path, after);
      fixed.push(path);
    }
  }
  if (said.size > 0) {
    notes.push(
      `Select values are written exactly as their options in app/schema.json: ${[...said].join(', ')}.`,
    );
  }
  return fixed;
}

function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split('\n').length;
}

const OPERATIONS = ['list', 'view', 'create', 'update', 'delete'];

/**
 * J7 follow-up: access the pages can never meet. Visitor data with no `access` and no rules is the owner's alone (every
 * visitor sees an empty list); a create rule that checks `data.<field>` when a page creating those records never sends
 * that field is a 403 on every save.
 */
function accessWarnings(
  files: ReadonlyMap<string, string>,
  collections: NonNullable<SchemaShape['collections']>,
): CodeDiagnostic[] {
  const warnings: CodeDiagnostic[] = [];
  const pages = [...files].filter(([path]) => CODE_RE.test(path) && path.startsWith('src/'));
  for (const [name, collection] of Object.entries(collections)) {
    const rules = collection.rules ?? {};
    const used = pages.some(([, source]) => new RegExp(`['"\`]${name}['"\`]`).test(source));
    if (
      collection.kind === 'user-data' &&
      collection.access === undefined &&
      collection.actionAccess === undefined &&
      OPERATIONS.every((operation) => rules[operation] === undefined) &&
      used
    ) {
      warnings.push({
        file: APP_SCHEMA_PATH,
        line: null,
        column: null,
        message: `${name} is visitor data with no "access" and no "rules", so only the owner can read or add it: every visitor sees nothing. Give it "access" ("members", "own" or "participants:<fields>") or rules for list, view and create.`,
      });
    }
    const create = rules.create ?? '';
    const needed = [...new Set([...create.matchAll(/\bdata\.(\w+)\b/g)].map((match) => match[1]!))];
    if (needed.length === 0) continue;
    const mutation = new RegExp(`\\buseMutation\\s*\\(\\s*['"]${name}['"]`);
    for (const [path, source] of pages) {
      if (!mutation.test(source)) continue;
      const creates = [...source.matchAll(/\.create\s*\(/g)].map((match) => {
        const start = match.index + match[0].length;
        return source.slice(start, groupEnd(source, start));
      });
      // A create built from a variable (`create(values)`) may send anything: only literal objects are checked.
      if (creates.length === 0 || creates.some((args) => !args.trimStart().startsWith('{')))
        continue;
      for (const field of needed) {
        const sent = new RegExp(`(?:^|[{,\\s])${field}\\s*[:,}]|\\.\\.\\.`);
        if (!creates.some((args) => sent.test(args))) {
          warnings.push({
            file: path,
            line: lineAt(source, source.search(/\.create\s*\(/)),
            column: null,
            message: `The create rule of ${name} checks data.${field}, but this page creates ${name} without ${field}, so every save is refused (403). Send ${field} in create() (for the signed-in person, user.id), or check createdBy == auth.id instead (the platform sets it).`,
          });
        }
      }
    }
  }
  return warnings;
}

/*
 * WRITE CHECK (BUILD-REVIEW, 2026-11-11): saves the API refuses, found before they ship. A meal planner's "Save recipe"
 * wrote to a collection app/schema.json didn't have; a book club sent `suggestedBy: user.id` into a link to members.
 * Every `useMutation('<c>')` create or update and every `useAction('<a>').run(…)` whose values are written out is
 * compared with the field each value lands in, by the rules the API applies (`checkRecordInput` in
 * @repo/shared/app records.ts, `RuntimeDataService.action`):
 *
 * - `fixAppWrites` (the autofix, before the build) fixes what is mechanical: a collection named in another form
 *   (`recipe`, `savedRecipes`), a collection the schema lacks added from the page's use (live apps; sample mode infers
 *   its whole schema), a number or yes/no sent as text (`'5'`), a date sent as a date-time, a select value that names
 *   one option by a word, and in sample mode (code owns that schema) a link fed a person's id, a required or readonly
 *   field the page never sends or sets.
 * - `followWrites` (the save gate, after the schema follow-up) retypes a field this write just defined when the page
 *   feeds it something else (a link fed `user.id` becomes a person id; a select gets the value as an option), then
 *   returns the saves the API would still refuse, new in this write, so the gate holds their page with one instruction.
 * - `appValueWarnings` lists every problem as a build warning for every caller (the finish pass's list).
 */

const ACTIONS_PATH = 'app/actions.json';
const AUTH_PATH = 'app/auth.json';
const BUILT_IN = new Set<string>(BUILT_IN_FIELDS);

/** A record save or an action run a page sends, with its values when they are written out (`{ … }`). */
export interface AppWrite {
  path: string;
  line: number;
  /** The collection (create, update) or the action (run). */
  target: string;
  method: 'create' | 'update' | 'run';
  /** Where the values object opens (`{`), or -1 when the values are a variable. */
  open: number;
  entries: ObjectEntry[];
  /** `{ ...form, … }`: may send other fields too. */
  spread: boolean;
}

/** A collection or action a page names in a kit hook (`useRecords('tasks'`, `useAction('book'`). */
export interface HookUse {
  path: string;
  line: number;
  hook: string;
  name: string;
  /** Where the quoted name starts (at its quote). */
  at: number;
}

const GENERIC = String.raw`(?:<(?:[^<>()]|<[^<>()]*>)*>)?`;
const BINDING_RE = new RegExp(
  String.raw`\b(?:const|let|var)\s+(\w+|\{[^}]*\})\s*=\s*use(Mutation|Action)\s*${GENERIC}\(\s*(['"\x60])([A-Za-z][\w-]*)\3\s*\)`,
  'g',
);
const HOOK_USE_RE = new RegExp(
  String.raw`\buse(Records|LiveQuery|Query|Record|Related|Mutation|Action)\s*${GENERIC}\(\s*(['"\x60])([A-Za-z][\w-]*)\2`,
  'g',
);

const escapeRe = (text: string) => text.replaceAll(/[$.]/g, (ch) => `\\${ch}`);

/** The kit data hooks a file calls with a literal name, and the saves it sends through them. */
export function appWrites(path: string, source: string): { writes: AppWrite[]; uses: HookUse[] } {
  const uses: HookUse[] = [...source.matchAll(HOOK_USE_RE)].map((match) => ({
    path,
    line: lineAt(source, match.index),
    hook: `use${match[1]}`,
    name: match[3]!,
    // The opening quote: the match ends with the name and its closing quote.
    at: match.index + match[0].length - match[3]!.length - 2,
  }));
  type Binding = { at: number; target: string; method: AppWrite['method']; call: string };
  const bindings: Binding[] = [];
  for (const match of source.matchAll(BINDING_RE)) {
    const binding = match[1]!;
    const methods: AppWrite['method'][] = match[2] === 'Action' ? ['run'] : ['create', 'update'];
    if (binding.startsWith('{')) {
      for (const part of binding.slice(1, -1).split(',')) {
        const [method, name] = part.split(':').map((word) => word.trim());
        if (methods.includes(method as AppWrite['method'])) {
          bindings.push({
            at: match.index,
            target: match[4]!,
            method: method as AppWrite['method'],
            call: String.raw`(?<![\w.$])(?<!function\s)${escapeRe(name || method!)}\s*\(`,
          });
        }
      }
    } else {
      for (const method of methods) {
        bindings.push({
          at: match.index,
          target: match[4]!,
          method,
          call: String.raw`(?<![\w.$])${escapeRe(binding)}\s*[?!]?\.\s*${method}\s*\(`,
        });
      }
    }
  }
  const writes: AppWrite[] = [];
  for (const binding of bindings) {
    for (const found of source.matchAll(new RegExp(binding.call, 'g'))) {
      // Two screens in one file may bind the same name: a call belongs to the nearest binding before it.
      const owner = bindings
        .filter((other) => other.call === binding.call && other.at < found.index)
        .toSorted((a, b) => b.at - a.at)[0];
      if (owner !== binding) continue;
      const argsAt = found.index + found[0].length;
      const end = groupEnd(source, argsAt);
      let at = skipSpace(source, argsAt);
      if (binding.method === 'update') {
        const comma = firstComma(source, at, end);
        if (comma < 0) continue;
        at = skipSpace(source, comma + 1);
      }
      const literal = source[at] === '{';
      writes.push({
        path,
        line: lineAt(source, found.index + found[0].search(/\S/)),
        target: binding.target,
        method: binding.method,
        open: literal ? at : -1,
        entries: literal ? objectEntries(source, at) : [],
        spread: literal && spreadsObject(source, at),
      });
    }
  }
  return { writes, uses };
}

/** What a written value is, as far as the text shows. */
type Value =
  | { kind: 'account' }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean' }
  | { kind: 'empty' }
  | { kind: 'iso' }
  | { kind: 'date' }
  | { kind: 'now' }
  | { kind: 'property'; name: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'other' };

/** The signed-in person's account id: `user.id`, `user!.id`, `auth.user?.id`, `auth.id`. (`me.id` may be a profile.) */
const ACCOUNT_RE =
  /^(?:(?:auth|session)\s*[?!]?\.\s*)?(?:user|currentUser|authUser|signedInUser)\s*[?!]?\.\s*id$|^auth\s*[?!]?\.\s*id$/;
const PROPERTY_RE = /^[A-Za-z_$][\w$]*(?:\s*[?!]?\.\s*[A-Za-z_$][\w$]*)+$/;

function splitTop(text: string): string[] {
  const items: string[] = [];
  let from = 0;
  for (let comma = firstComma(text, 0, text.length); comma >= 0;) {
    items.push(text.slice(from, comma));
    from = comma + 1;
    comma = firstComma(text, from, text.length);
  }
  items.push(text.slice(from));
  return items.map((item) => item.trim()).filter(Boolean);
}

function valueOf(text: string): Value {
  let value = text
    .trim()
    .replace(/\s+as\s+[\w.<>'"|[\] ]+$/, '')
    .replace(/\s*\?\?\s*(?:''|""|null|undefined)$/, '')
    .trim();
  while (value.startsWith('(') && groupEnd(value, 1) === value.length - 1) {
    value = value.slice(1, -1).trim();
  }
  if (
    ACCOUNT_RE.test(value) ||
    /^[\w$]+(?:\s*[?!]?\.\s*[\w$]+)*\s*[?!]?\.\s*createdBy$/.test(value)
  ) {
    return { kind: 'account' };
  }
  const quoted =
    /^'((?:\\.|[^'\\\n])*)'$/.exec(value) ??
    /^"((?:\\.|[^"\\\n])*)"$/.exec(value) ??
    /^`([^`$\\]*)`$/.exec(value);
  if (quoted) return { kind: 'string', value: quoted[1]! };
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return { kind: 'number', value: Number(value) };
  if (value === 'true' || value === 'false') return { kind: 'boolean' };
  if (value === 'null' || value === 'undefined') return { kind: 'empty' };
  if (/^new Date\([^()]*(?:\([^()]*\)[^()]*)*\)\.toISOString\(\)$/.test(value))
    return { kind: 'iso' };
  if (/^new Date\([^()]*(?:\([^()]*\)[^()]*)*\)$/.test(value)) return { kind: 'date' };
  if (value === 'Date.now()') return { kind: 'now' };
  if (PROPERTY_RE.test(value)) {
    const name = /([A-Za-z_$][\w$]*)$/.exec(value)![1]!;
    return name === 'length' ? { kind: 'other' } : { kind: 'property', name };
  }
  if (value.startsWith('[') && groupEnd(value, 1) === value.length - 1) {
    return { kind: 'list', items: splitTop(value.slice(1, -1)) };
  }
  return { kind: 'other' };
}

/** A save the API refuses (`refuse`) or that is likely wrong (`warn`), with what code can do about it. */
export interface WriteProblem {
  path: string;
  line: number;
  severity: 'refuse' | 'warn';
  /** One line: what's wrong and the one thing to do. */
  message: string;
  fix?: WriteFix;
  /** The type check reports it too (a key the record type lacks): left out of the warnings. */
  typed?: true;
}

export type WriteFix =
  /** Replace `[at, end)` in the page with `text`. */
  | { kind: 'code'; at: number; end: number; text: string; note: string }
  /** Change the field in app/schema.json: allowed in sample mode, and (unless `sampleOnly`) on a field this write
   * defines. */
  | {
      kind: 'schema';
      collection: string;
      field: string;
      change: 'text' | 'option' | 'optional' | 'writable';
      option?: string;
      sampleOnly?: true;
      note: string;
    };

const TEXT_TYPES = new Set(['text', 'longText', 'markdown', 'email', 'phone', 'url', 'slug']);
const NUMBER_TYPES = new Set(['integer', 'number', 'money', 'stock']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** What `<record>.<name>` holds, read from the schema: a link to one collection, plain text, or unknown. */
function propertyMeaning(
  name: string,
  collections: NonNullable<SchemaShape['collections']>,
): { to: string } | 'text' | null {
  if (name === 'id') return null;
  const defs = Object.values(collections).flatMap((collection) => {
    const field = collection?.fields?.[name];
    return field ? [field] : [];
  });
  if (defs.length === 0) return null;
  if (defs.every((field) => field.type === 'relation' && !field.many)) {
    const targets = new Set(defs.map((field) => field.to));
    return targets.size === 1 ? { to: [...targets][0]! } : null;
  }
  return defs.every((field) => TEXT_TYPES.has(field.type ?? '') || field.type === 'select') &&
    !/Ids?$/.test(name)
    ? 'text'
    : null;
}

const quoteLike = (raw: string, text: string) => {
  const quote = /^\s*(['"`])/.exec(raw)?.[1] ?? "'";
  return `${quote}${text}${quote}`;
};

/** The one option a value names by a whole word (`'progress'` for "In progress"), or null. */
function optionByWord(value: string, options: readonly string[]): string | null {
  const word = normalized(value);
  if (word.length < 3) return null;
  const matches = options.filter((option) =>
    option
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .includes(word),
  );
  return matches.length === 1 ? matches[0]! : null;
}

/** A name a page meant for one of `names`: a typo of at most one letter in a long name, else null. */
function closeName(name: string, names: readonly string[]): string | null {
  const lower = name.toLowerCase();
  const exact = names.filter((candidate) => candidate.toLowerCase() === lower);
  if (exact.length === 1) return exact[0]!;
  const near = names.filter(
    (candidate) =>
      name.length >= 6 &&
      candidate.length >= 6 &&
      editDistance(lower, candidate.toLowerCase()) === 1,
  );
  return near.length === 1 ? near[0]! : null;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length]!;
}

/** A refusal: the API refuses every such save. */
const refuse = (message: string, fix?: WriteFix) => ({
  severity: 'refuse' as const,
  message,
  ...(fix ? { fix } : {}),
});

const quotedList = (names: readonly string[]) => names.map((name) => `'${name}'`).join(', ');

/** One value against the field it lands in. */
function checkField(
  write: AppWrite,
  entry: ObjectEntry,
  field: FieldShape,
  collections: NonNullable<SchemaShape['collections']>,
): Omit<WriteProblem, 'path' | 'line'> | null {
  const name = `${write.target}.${entry.key}`;
  const value = valueOf(entry.value);
  const end = entry.valueAt + entry.value.length;
  const code = (text: string, note: string): WriteFix => ({
    kind: 'code',
    at: entry.valueAt,
    end,
    text,
    note,
  });
  if (value.kind === 'empty' || value.kind === 'other') return null;
  const type = field.type ?? '';
  if (type === 'relation' && !field.many) {
    const to = field.to ?? 'other';
    if (value.kind === 'account') {
      return refuse(
        `${name} links to a ${to} record, but this ${write.method}() sends the signed-in person's account id (${entry.value.trim()}), so the API refuses every save. Make ${entry.key} a text field in app/schema.json ("${entry.key}": { "type": "text" }): it then holds the person's id, which pages compare with user.id.`,
        {
          kind: 'schema',
          collection: write.target,
          field: entry.key,
          change: 'text',
          note: `app/schema.json: ${name} holds the signed-in person's id (${entry.value.trim()}), so it's a text field (a person id) now, not a link to ${to}.`,
        },
      );
    }
    if (value.kind === 'string' && !UUID_RE.test(value.value)) {
      return refuse(
        `${name} links to a ${to} record, so it holds that record's id, not '${value.value}': the API refuses every save. Read the ${to} records (useRecords('${to}')) and set ${entry.key} to the chosen one's id.`,
      );
    }
    if (value.kind === 'number' || value.kind === 'boolean' || value.kind === 'list') {
      return refuse(
        `${name} links to one ${to} record, so it holds that record's id (text), not ${entry.value.trim()}: the API refuses every save. Set ${entry.key} to a ${to} record's id.`,
      );
    }
    if (value.kind === 'property') {
      const meaning = propertyMeaning(value.name, collections);
      if (meaning === 'text') {
        return refuse(
          `${name} links to a ${to} record, but ${entry.value.trim()} is text (a name or title), not a record id: the API refuses every save. Send the ${to} record's id (record.id).`,
        );
      }
      if (meaning && meaning.to !== to) {
        return {
          severity: 'warn',
          message: `${name} links to a ${to} record, but ${entry.value.trim()} holds the id of a ${meaning.to} record, so the API won't find it. Send a ${to} record's id.`,
        };
      }
    }
    return null;
  }
  if (type === 'select' || type === 'multiSelect') {
    const options = Array.isArray(field.options)
      ? field.options.filter((option): option is string => typeof option === 'string')
      : [];
    const outside = (literal: string) =>
      refuse(
        `${name} is a select field whose options are ${quotedList(options)}; '${literal}' isn't one, so the API refuses every save. Use one of those, or add '${literal}' to the options of ${name} in app/schema.json.`,
        type === 'select'
          ? {
              kind: 'schema',
              collection: write.target,
              field: entry.key,
              change: 'option',
              option: literal,
              note: `app/schema.json: added '${literal}' to the options of ${name}, because a page saves it.`,
            }
          : undefined,
      );
    if (type === 'select' && value.kind === 'string') {
      const literal = value.value;
      if (literal === '' || options.includes(literal)) return null;
      const option = optionFor(literal, [{ options }]) ?? optionByWord(literal, options);
      return option
        ? {
            severity: 'warn',
            message: `${name} is a select field: '${literal}' means its option '${option}', written exactly so.`,
            fix: code(
              quoteLike(entry.value, option),
              `Select values are written exactly as their options in app/schema.json: ${entry.key} '${literal}' is now '${option}'.`,
            ),
          }
        : outside(literal);
    }
    if (type === 'multiSelect' && value.kind === 'list') {
      for (const item of value.items) {
        const literal = valueOf(item);
        if (literal.kind === 'string' && literal.value !== '' && !options.includes(literal.value)) {
          return outside(literal.value);
        }
      }
      return null;
    }
    if (value.kind === 'number' || value.kind === 'boolean') {
      return refuse(
        `${name} is a select field: send one of ${quotedList(options)} (text), not ${entry.value.trim()}.`,
      );
    }
    return null;
  }
  if (NUMBER_TYPES.has(type)) {
    const whole = type !== 'number';
    if (value.kind === 'string') {
      const number = Number(value.value);
      if (
        value.value.trim() !== '' &&
        Number.isFinite(number) &&
        (!whole || Number.isInteger(number))
      ) {
        return {
          severity: 'warn',
          message: `${name} is a number: send ${number}, not '${value.value}'.`,
          fix: code(
            String(number),
            `${name} is a number field: '${value.value}' is now ${number} (the API refuses numbers sent as text).`,
          ),
        };
      }
      return refuse(
        `${name} is a ${type === 'money' ? 'money field (whole cents)' : 'number'}, and '${value.value}' is text, so the API refuses every save. Send a number${type === 'money' ? ' of cents (1250 is 12.50)' : ''}.`,
      );
    }
    if (value.kind === 'number' && whole && !Number.isInteger(value.value)) {
      return refuse(
        type === 'money'
          ? `${name} is money in whole cents, so ${value.value} is refused: send ${Math.round(value.value * 100)} for ${value.value}.`
          : `${name} is a whole number, so ${value.value} is refused: round it (Math.round).`,
      );
    }
    if (['boolean', 'iso', 'date', 'list'].includes(value.kind)) {
      return refuse(
        `${name} is a number, and ${entry.value.trim()} isn't one, so the API refuses every save. Send a number.`,
      );
    }
    return null;
  }
  if (type === 'boolean') {
    if (value.kind === 'string' && (value.value === 'true' || value.value === 'false')) {
      return {
        severity: 'warn',
        message: `${name} is true or false: send ${value.value} without quotes.`,
        fix: code(
          value.value,
          `${name} is a yes/no field: '${value.value}' is now ${value.value} (the API refuses it as text).`,
        ),
      };
    }
    if (value.kind === 'string' || value.kind === 'number' || value.kind === 'list') {
      return refuse(
        `${name} is true or false, so ${entry.value.trim()} is refused by the API. Send true or false.`,
      );
    }
    return null;
  }
  if (type === 'date') {
    const trimmed = entry.value.trim();
    if (value.kind === 'iso') {
      return {
        severity: 'warn',
        message: `${name} is a date (2026-10-14), so a date-time is refused: add .slice(0, 10).`,
        fix: code(
          `${trimmed}.slice(0, 10)`,
          `${name} is a date: ${trimmed} is now ${trimmed}.slice(0, 10) (the API takes 2026-10-14, not a date-time).`,
        ),
      };
    }
    if (value.kind === 'date' || value.kind === 'now') {
      const fixed =
        value.kind === 'now'
          ? 'new Date().toISOString().slice(0, 10)'
          : `${trimmed}.toISOString().slice(0, 10)`;
      return {
        severity: 'warn',
        message: `${name} is a date like 2026-10-14: send ${fixed}.`,
        fix: code(
          fixed,
          `${name} is a date: ${trimmed} is now ${fixed} (the API takes 2026-10-14).`,
        ),
      };
    }
    if (
      (value.kind === 'string' && !DATE_RE.test(value.value)) ||
      value.kind === 'number' ||
      value.kind === 'boolean'
    ) {
      return refuse(
        `${name} is a date like 2026-10-14, so ${trimmed} is refused by the API. Send the date as YYYY-MM-DD.`,
      );
    }
    return null;
  }
  if (type === 'datetime') {
    if (value.kind === 'now') {
      return {
        severity: 'warn',
        message: `${name} is a date and time: send new Date().toISOString().`,
        fix: code(
          'new Date().toISOString()',
          `${name} is a date and time: Date.now() is now new Date().toISOString() (the API refuses a number there).`,
        ),
      };
    }
    if (
      (value.kind === 'string' && Number.isNaN(Date.parse(value.value))) ||
      value.kind === 'number' ||
      value.kind === 'boolean'
    ) {
      return refuse(
        `${name} is a date and time, so ${entry.value.trim()} is refused by the API. Send new Date(…).toISOString().`,
      );
    }
    return null;
  }
  if (type === 'time') {
    if (
      (value.kind === 'string' && !TIME_RE.test(value.value)) ||
      value.kind === 'number' ||
      value.kind === 'boolean'
    ) {
      return refuse(
        `${name} is a time like 09:30, so ${entry.value.trim()} is refused by the API. Send HH:MM.`,
      );
    }
    return null;
  }
  if (TEXT_TYPES.has(type)) {
    if (value.kind === 'number') {
      return {
        severity: 'warn',
        message: `${name} is text: send '${entry.value.trim()}'.`,
        fix: code(
          `'${entry.value.trim()}'`,
          `${name} is a text field: ${entry.value.trim()} is now '${entry.value.trim()}' (the API refuses a number there).`,
        ),
      };
    }
    if (value.kind === 'boolean' || value.kind === 'list') {
      return refuse(
        `${name} is text, so ${entry.value.trim()} is refused by the API. Send text, or change the field's type in app/schema.json.`,
      );
    }
    return null;
  }
  return null;
}

/** An action input against its declared type (`RuntimeDataService.action`). */
function checkInput(
  write: AppWrite,
  entry: ObjectEntry,
  type: unknown,
): Omit<WriteProblem, 'path' | 'line'> | null {
  const value = valueOf(entry.value);
  const name = `${write.target}'s input ${entry.key}`;
  const trimmed = entry.value.trim();
  const fix = (text: string, note: string): WriteFix => ({
    kind: 'code',
    at: entry.valueAt,
    end: entry.valueAt + entry.value.length,
    text,
    note,
  });
  if (value.kind === 'other' || value.kind === 'property' || value.kind === 'account') return null;
  if (type === 'id' && value.kind !== 'string') {
    return value.kind === 'empty'
      ? null
      : {
          severity: 'refuse',
          message: `${name} is an id (a record's id text), so ${trimmed} is refused. Send the record's id.`,
        };
  }
  if (type === 'id' && value.kind === 'string' && !UUID_RE.test(value.value)) {
    return {
      severity: 'refuse',
      message: `${name} is a record's id, not '${value.value}': the run is refused. Send the chosen record's id.`,
    };
  }
  if (type === 'number' && value.kind === 'string') {
    const number = Number(value.value);
    return value.value.trim() !== '' && Number.isFinite(number)
      ? {
          severity: 'warn',
          message: `${name} is a number: send ${number}.`,
          fix: fix(String(number), `${name} is a number: '${value.value}' is now ${number}.`),
        }
      : {
          severity: 'refuse',
          message: `${name} is a number, so '${value.value}' is refused. Send a number.`,
        };
  }
  if (type === 'string' && value.kind === 'number') {
    return {
      severity: 'warn',
      message: `${name} is text: send '${trimmed}'.`,
      fix: fix(`'${trimmed}'`, `${name} is text: ${trimmed} is now '${trimmed}'.`),
    };
  }
  if (
    type === 'boolean' &&
    value.kind === 'string' &&
    (value.value === 'true' || value.value === 'false')
  ) {
    return {
      severity: 'warn',
      message: `${name} is true or false.`,
      fix: fix(value.value, `${name} is true or false: '${value.value}' is now ${value.value}.`),
    };
  }
  const kinds: Record<string, readonly Value['kind'][]> = {
    string: ['string', 'iso'],
    number: ['number', 'now'],
    boolean: ['boolean'],
  };
  if (
    typeof type === 'string' &&
    kinds[type] &&
    !kinds[type].includes(value.kind) &&
    value.kind !== 'empty'
  ) {
    return {
      severity: 'refuse',
      message: `${name} is ${type === 'string' ? 'text' : type === 'number' ? 'a number' : 'true or false'}, so ${trimmed} is refused. Send ${type === 'string' ? 'text' : type === 'number' ? 'a number' : 'true or false'}.`,
    };
  }
  return null;
}

/** Plural, singular and snake_case forms of a collection name a page may have meant. */
function collectionFor(name: string, names: readonly string[]): string | null {
  const snake = name
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replaceAll('-', '_')
    .toLowerCase();
  const forms = new Set(
    [
      snake,
      `${snake}s`,
      `${snake}es`,
      snake.replace(/y$/, 'ies'),
      snake.replace(/s$/, ''),
      snake.replace(/es$/, ''),
      snake.replace(/ies$/, 'y'),
    ].filter((form) => form !== name),
  );
  const matches = names.filter((candidate) => forms.has(candidate));
  return matches.length === 1 ? matches[0]! : null;
}

function actionsOf(files: ReadonlyMap<string, string>): ActionsShape | null {
  return (lenientJson(files.get(ACTIONS_PATH) ?? '')?.value as ActionsShape | undefined) ?? null;
}

/**
 * Every save the pages send that the API would refuse or likely gets wrong, checked against `schema` (default:
 * app/schema.json in `files`) and app/actions.json. Only literal names and written-out values are checked.
 */
export function writeProblems(
  files: ReadonlyMap<string, string>,
  schema: SchemaShape | null | undefined = schemaOf(files),
): WriteProblem[] {
  const collections = schema?.collections;
  if (!collections) return [];
  const sample = isSampleMode(files);
  const actions = actionsOf(files)?.actions ?? {};
  const names = Object.keys(collections);
  const problems: WriteProblem[] = [];
  for (const [path, source] of files) {
    if (!CODE_RE.test(path) || !path.startsWith('src/')) continue;
    const { writes, uses } = appWrites(path, source);
    const said = new Set<string>();
    for (const use of uses) {
      if (said.has(use.name)) continue;
      said.add(use.name);
      if (use.hook === 'useAction') {
        // K1: an app on sample data runs no actions (the demo refuses them; Make it real moves logic into them).
        if (actions[use.name] && !sample) continue;
        const known = Object.keys(actions);
        problems.push({
          path,
          line: use.line,
          severity: 'refuse',
          message: sample
            ? `useAction('${use.name}'): an app on sample data has no actions, so every run is refused. Do this with useMutation in the screen (the app's logic lives in the screens).`
            : `useAction('${use.name}'): app/actions.json has no action ${use.name}${known.length > 0 ? ` (it has ${quotedList(known)})` : ''}, so every run is refused. ${known.length > 0 ? 'Use one of those, or add' : 'Add'} ${use.name} to app/actions.json in the same write.`,
        });
        continue;
      }
      if (collections[use.name]) continue;
      const near = collectionFor(use.name, names);
      problems.push({
        path,
        line: use.line,
        severity: 'refuse',
        message: `${use.hook}('${use.name}'): app/schema.json has no collection ${use.name}, so every read and save of it fails. ${near ? `Use '${near}', or add` : 'Add'} "${use.name}" to app/schema.json in the same write (its fields, "kind" and "access").`,
      });
    }
    for (const write of writes) {
      const at = (entry: ObjectEntry) => lineAt(source, entry.keyAt);
      if (write.method === 'run') {
        const action = actions[write.target];
        if (!action || write.open < 0) continue;
        const input = action.input ?? {};
        const declared = Object.keys(input);
        const sent = new Set(write.entries.map((entry) => entry.key));
        for (const entry of write.entries) {
          if (!Object.hasOwn(input, entry.key)) {
            const meant = closeName(
              entry.key,
              declared.filter((key) => !sent.has(key)),
            );
            problems.push({
              path,
              line: at(entry),
              severity: 'refuse',
              message: `useAction('${write.target}').run() sends ${entry.key}, which the action's input doesn't have (${declared.length > 0 ? quotedList(declared) : 'none'}), so every run is refused. ${meant ? `Rename it to ${meant}` : 'Take it out'}, or add "${entry.key}" to ${write.target}.input in app/actions.json.`,
              ...(meant
                ? {
                    fix: {
                      kind: 'code' as const,
                      at: entry.keyAt,
                      end: entry.keyAt + entry.key.length,
                      text: entry.value === entry.key ? `${meant}: ${entry.key}` : meant,
                      note: `${path}: ${write.target}'s input ${entry.key} is now ${meant} (the input app/actions.json declares).`,
                    },
                  }
                : {}),
            });
            continue;
          }
          const found = checkInput(write, entry, input[entry.key]);
          if (found) problems.push({ path, line: at(entry), ...found });
        }
        if (!write.spread) {
          for (const key of declared.filter((name) => !sent.has(name))) {
            problems.push({
              path,
              line: write.line,
              severity: 'refuse',
              message: `useAction('${write.target}').run() doesn't send ${key}, which the action needs (${String(input[key])}), so every run is refused. Send ${key} in run({ … }).`,
            });
          }
        }
        continue;
      }
      const collection = collections[write.target];
      if (!collection || write.open < 0) continue;
      const fields = collection.fields ?? {};
      let unknown = false;
      for (const entry of write.entries) {
        if (BUILT_IN.has(entry.key)) continue;
        const field = fields[entry.key];
        if (!field) {
          unknown = true;
          problems.push({
            path,
            line: at(entry),
            severity: 'refuse',
            typed: true,
            message: `${write.target} has no field ${entry.key} (fields: ${Object.keys(fields).join(', ')}), so the API refuses every save with it. Rename it to one of those, or add "${entry.key}" to ${write.target} in app/schema.json.`,
          });
          continue;
        }
        if (field.hidden || field.readonly) {
          const what = field.hidden
            ? "hidden (the owner's alone)"
            : 'readonly (only the owner or an action sets it)';
          problems.push({
            path,
            line: at(entry),
            severity: 'refuse',
            message: `${write.target}.${entry.key} is ${what}, so a visitor's save that sends it is refused. Take ${entry.key} out of this ${write.method}(), or remove "${field.hidden ? 'hidden' : 'readonly'}" from it in app/schema.json.`,
            ...(field.readonly && !field.hidden
              ? {
                  fix: {
                    kind: 'schema' as const,
                    collection: write.target,
                    field: entry.key,
                    change: 'writable' as const,
                    sampleOnly: true as const,
                    note: `app/schema.json: ${write.target}.${entry.key} is no longer readonly, because a screen sets it (sample data: who may change what is set up when the app is made real).`,
                  },
                }
              : {}),
          });
          continue;
        }
        const found = checkField(write, entry, field, collections);
        if (found) problems.push({ path, line: at(entry), ...found });
      }
      if (write.method === 'create' && !write.spread && !unknown) {
        const sent = new Set(write.entries.map((entry) => entry.key));
        for (const [key, field] of Object.entries(fields)) {
          if (
            !field?.required ||
            sent.has(key) ||
            field.default !== undefined ||
            field.hidden ||
            field.readonly
          )
            continue;
          problems.push({
            path,
            line: write.line,
            severity: 'refuse',
            message: `This page creates ${write.target} without ${key}, which app/schema.json marks required, so the API refuses every save. Send ${key} in create({ … }), or remove "required" from ${write.target}.${key} in app/schema.json.`,
            fix: {
              kind: 'schema',
              collection: write.target,
              field: key,
              change: 'optional',
              sampleOnly: true,
              note: `app/schema.json: ${write.target}.${key} is no longer required, because a screen creates ${write.target} without it.`,
            },
          });
        }
      }
    }
  }
  return problems;
}

const problemKey = (problem: WriteProblem) => `${problem.path}\u0000${problem.message}`;

type SchemaJson = {
  version?: number;
  collections?: Record<
    string,
    Record<string, unknown> & { fields?: Record<string, Record<string, unknown>> }
  >;
};

/** Applies a schema change to `schema` in place; whether it changed anything. */
function changeField(schema: SchemaJson, fix: Extract<WriteFix, { kind: 'schema' }>): boolean {
  const fields = schema.collections?.[fix.collection]?.fields;
  const field = fields?.[fix.field];
  if (!fields || !field) return false;
  switch (fix.change) {
    case 'text':
      if (field.type !== 'relation') return false;
      fields[fix.field] = {
        type: 'text',
        ...(typeof field.label === 'string'
          ? { label: field.label }
          : { label: labelOf(fix.field) }),
        ...(field.required === true ? { required: true } : {}),
      };
      return true;
    case 'option': {
      const options = Array.isArray(field.options) ? (field.options as unknown[]) : null;
      if (!options || !fix.option || options.includes(fix.option) || fix.option.length > 60)
        return false;
      field.options = [...options, fix.option];
      return true;
    }
    case 'optional':
      if (field.required !== true) return false;
      delete field.required;
      return true;
    case 'writable':
      if (field.readonly !== true) return false;
      delete field.readonly;
      return true;
    default:
      return false;
  }
}

/** Code fixes applied to one file, last first so earlier offsets stay right. */
function applyCodeFixes(
  source: string,
  fixes: readonly Extract<WriteFix, { kind: 'code' }>[],
): string {
  let out = source;
  let floor = Number.POSITIVE_INFINITY;
  for (const fix of [...fixes].toSorted((a, b) => b.at - a.at)) {
    if (fix.end > floor) continue;
    out = `${out.slice(0, fix.at)}${fix.text}${out.slice(fix.end)}`;
    floor = fix.at;
  }
  return out;
}

/**
 * Live apps: a collection the changed pages use that app/schema.json lacks. Named in another form of one it has
 * (`recipe`, `savedRecipes` for `saved_recipes`), the page is renamed; else it's added, its fields and kind worked out
 * from the pages as sample mode does (what they create, update, filter and sort by; the build's schema follow-up then
 * adds what they read), with access `own` for visitor data and `public` for the owner's content. Returns the paths
 * changed; `notes` gets one line each.
 */
function addMissingCollections(
  files: Map<string, string>,
  paths: readonly string[],
  isLocked: (path: string) => boolean,
  notes: string[],
): string[] {
  if (isSampleMode(files) || isLocked(APP_SCHEMA_PATH)) return [];
  const schema = lenientJson(files.get(APP_SCHEMA_PATH) ?? '')?.value as SchemaJson | undefined;
  if (!schema?.collections || typeof schema.collections !== 'object') return [];
  const collections = schema.collections;
  const missing = new Map<string, HookUse[]>();
  for (const path of paths) {
    const source = files.get(path);
    if (source === undefined || !CODE_RE.test(path) || !path.startsWith('src/') || isLocked(path))
      continue;
    for (const use of appWrites(path, source).uses) {
      if (use.hook !== 'useAction' && !collections[use.name]) {
        missing.set(use.name, [...(missing.get(use.name) ?? []), use]);
      }
    }
  }
  if (missing.size === 0) return [];
  const changed = new Set<string>();
  const renames = new Map<string, { at: number; from: string; to: string }[]>();
  const added: string[] = [];
  for (const [name, uses] of missing) {
    const near = collectionFor(name, Object.keys(collections));
    const snake = name
      .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replaceAll('-', '_')
      .toLowerCase();
    const to =
      near ??
      (COLLECTION_NAME_RE.test(name) ? null : COLLECTION_NAME_RE.test(snake) ? snake : null);
    if (to) {
      for (const use of uses) {
        renames.set(use.path, [...(renames.get(use.path) ?? []), { at: use.at, from: name, to }]);
      }
      const where = [...new Set(uses.map((use) => use.path))].join(', ');
      notes.push(
        near
          ? `${where}: the collection '${name}' is now '${near}', the name app/schema.json has for it.`
          : `${where}: the collection '${name}' is now '${to}' (collection names are lowercase with _).`,
      );
      if (near) continue;
    }
    const collection = to ?? name;
    if (collections[collection] || added.includes(collection)) continue;
    if (!COLLECTION_NAME_RE.test(collection) || Object.keys(collections).length >= MAX_COLLECTIONS)
      continue;
    added.push(collection);
  }
  for (const [path, at] of renames) {
    let source = files.get(path)!;
    for (const rename of at.toSorted((a, b) => b.at - a.at)) {
      source = `${source.slice(0, rename.at + 1)}${rename.to}${source.slice(rename.at + 1 + rename.from.length)}`;
    }
    files.set(path, source);
    changed.add(path);
  }
  if (added.length > 0) {
    const use = screenUse(files);
    let visitors = false;
    for (const name of added) {
      const fields: Record<string, Record<string, unknown>> = {};
      for (const [field, kinds] of use.fields.get(name) ?? []) {
        fields[field] = { type: inferFieldType(field, kinds), label: labelOf(field) };
      }
      if (Object.keys(fields).length === 0) fields.title = { type: 'text', label: 'Title' };
      const written = use.written.has(name);
      visitors ||= written;
      const titleField = ['name', 'title', 'label'].find((field) => fields[field]?.type === 'text');
      collections[name] = {
        label: labelOf(name.replaceAll('_', ' ')),
        kind: written ? 'user-data' : 'content',
        ...(titleField ? { titleField } : {}),
        fields,
        access: written ? 'own' : 'public',
      };
      const where = [
        ...new Set((missing.get(name) ?? [...missing.values()].flat()).map((entry) => entry.path)),
      ];
      notes.push(
        `app/schema.json: added the collection ${name} (${Object.entries(fields)
          .map(([field, value]) => `${field} ${String(value.type)}`)
          .join(
            ', ',
          )}; ${written ? 'visitor data, access "own": each person sees what they added' : 'the owner\'s content, access "public"'}), because ${where.join(', ') || 'a page'} uses it. Change its fields or access if they should be different.`,
      );
    }
    schema.version ??= APP_SCHEMA_VERSION;
    files.set(APP_SCHEMA_PATH, `${JSON.stringify(schema, null, 2)}\n`);
    changed.add(APP_SCHEMA_PATH);
    if (visitors && !files.has(AUTH_PATH) && !isLocked(AUTH_PATH)) {
      files.set(AUTH_PATH, `${JSON.stringify({ version: 1 }, null, 2)}\n`);
      changed.add(AUTH_PATH);
    }
  }
  return [...changed];
}

/**
 * The autofix's part (before the build): missing collections in live apps, the mechanical value fixes in the changed
 * pages, and in sample mode the schema changes a screen's saves need. Returns the paths changed.
 */
export function fixAppWrites(
  files: Map<string, string>,
  paths: readonly string[],
  isLocked: (path: string) => boolean = () => false,
  notes: string[] = [],
): string[] {
  if (!files.has(APP_SCHEMA_PATH)) return [];
  const changed = new Set(addMissingCollections(files, paths, isLocked, notes));
  const touched = new Set([...paths, ...changed]);
  const problems = writeProblems(files);
  const byFile = new Map<string, Extract<WriteFix, { kind: 'code' }>[]>();
  for (const problem of problems) {
    if (problem.fix?.kind === 'code' && touched.has(problem.path) && !isLocked(problem.path)) {
      byFile.set(problem.path, [...(byFile.get(problem.path) ?? []), problem.fix]);
    }
  }
  for (const [path, fixes] of byFile) {
    const after = applyCodeFixes(files.get(path)!, fixes);
    if (after !== files.get(path)) {
      files.set(path, after);
      changed.add(path);
      notes.push(...new Set(fixes.map((fix) => fix.note)));
    }
  }
  if (isSampleMode(files) && !isLocked(APP_SCHEMA_PATH)) {
    const schema = lenientJson(files.get(APP_SCHEMA_PATH) ?? '')?.value as SchemaJson | undefined;
    let schemaChanged = false;
    for (const problem of problems) {
      if (problem.fix?.kind === 'schema' && schema && changeField(schema, problem.fix)) {
        schemaChanged = true;
        notes.push(problem.fix.note);
      }
    }
    if (schemaChanged) {
      files.set(APP_SCHEMA_PATH, `${JSON.stringify(schema, null, 2)}\n`);
      changed.add(APP_SCHEMA_PATH);
    }
  }
  return [...changed];
}

export interface WriteFollowResult {
  files: Map<string, string>;
  /** Fields this write defined, changed so the pages' saves are taken. */
  fixes: SchemaFix[];
  /** The saves the API will still refuse, new in this write: one diagnostic per page, with the instruction. */
  problems: CodeDiagnostic[];
}

/**
 * The save gate's part (a model's write, after the schema follow-up): a field this write defines that a page feeds
 * something else is changed to take it, then what the API would still refuse, and wasn't refused before this write,
 * comes back for the gate to hold.
 */
export async function followWrites(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
  isLocked: (path: string) => boolean = () => false,
): Promise<WriteFollowResult> {
  let next = new Map(files);
  const fixes: SchemaFix[] = [];
  const problems = writeProblems(next);
  if (problems.length === 0) return { files: next, fixes, problems: [] };
  if (!isSampleMode(next) && !isLocked(APP_SCHEMA_PATH)) {
    const schema = lenientJson(next.get(APP_SCHEMA_PATH) ?? '')?.value as SchemaJson | undefined;
    const saved = lenientJson(current.get(APP_SCHEMA_PATH) ?? '')?.value as SchemaJson | undefined;
    const fresh = (collection: string, field: string) =>
      JSON.stringify(saved?.collections?.[collection]?.fields?.[field]) !==
      JSON.stringify(schema?.collections?.[collection]?.fields?.[field]);
    let changed = false;
    for (const problem of problems) {
      const fix = problem.fix;
      if (fix?.kind !== 'schema' || fix.sampleOnly || !schema || !fresh(fix.collection, fix.field))
        continue;
      if (changeField(schema, fix)) {
        changed = true;
        fixes.push({
          kind: fix.change === 'text' ? 'retyped' : 'option',
          collection: fix.collection,
          field: fix.field,
          note: fix.note,
        });
      }
    }
    if (changed) {
      next = new Map(next);
      next.set(APP_SCHEMA_PATH, await formatCode(JSON.stringify(schema, null, 2), APP_SCHEMA_PATH));
    }
  }
  return { files: next, fixes, problems: writeRefusals(current, next) };
}

/**
 * The saves in `files` the API will refuse every time and that weren't refused before this write (a page the write
 * didn't touch keeps what it had): one diagnostic per page, every problem's instruction in it.
 */
export function writeRefusals(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
): CodeDiagnostic[] {
  const before = new Set(writeProblems(current).map(problemKey));
  const byFile = new Map<string, WriteProblem[]>();
  for (const problem of writeProblems(files)) {
    if (problem.severity !== 'refuse' || before.has(problemKey(problem))) continue;
    byFile.set(problem.path, [...(byFile.get(problem.path) ?? []), problem]);
  }
  return [...byFile].map(([path, found]) => ({
    file: path,
    line: found[0]!.line,
    column: null,
    message:
      found.length === 1
        ? found[0]!.message
        : `${found[0]!.message} Also: ${found
            .slice(1)
            .map((problem) => `line ${problem.line}: ${problem.message}`)
            .join(' ')}`,
  }));
}

/**
 * Values a page writes that the API will refuse or likely gets wrong (the write check above, plus a select value or
 * a relation name in saves it can't follow, like a helper's `save({ … })`), list reads it can't answer, and access no
 * page can meet. Build warnings for every caller.
 */
export function appValueWarnings(
  files: ReadonlyMap<string, string>,
  schema: SchemaShape | null | undefined,
): CodeDiagnostic[] {
  const { selects, relations } = indexOf(schema);
  const collections = schema?.collections ?? {};
  if (Object.keys(collections).length === 0) {
    return [];
  }
  // K2: an app on sample data has no access rules yet (the preview is permissive; K3 sets them up).
  const warnings: CodeDiagnostic[] = isSampleMode(files)
    ? []
    : [...accessWarnings(files, collections)];
  // A key the record type lacks is the type check's warning already.
  for (const problem of writeProblems(files, schema)) {
    if (!problem.typed) {
      warnings.push({
        file: problem.path,
        line: problem.line,
        column: null,
        message: problem.message,
      });
    }
  }
  for (const [path, source] of files) {
    if (!CODE_RE.test(path) || !path.startsWith('src/')) {
      continue;
    }
    warnings.push(...queryWarnings(path, source, collections));
    const checked = appWrites(path, source).writes.map((write) => write.open);
    for (const [start, end] of writeSpans(source)) {
      if (checked.some((open) => open >= start && open <= end)) {
        continue;
      }
      const span = source.slice(start, end);
      for (const match of span.matchAll(KEY_VALUE_RE)) {
        const key = match[2]!;
        const value = match[5]!;
        const offset = start + match.index + match[1]!.length;
        const lists = selects.get(key);
        if (lists && value !== '' && !lists.some((list) => list.options.includes(value))) {
          const options = [...new Set(lists.flatMap((list) => list.options))];
          warnings.push({
            file: path,
            line: lineAt(source, offset),
            column: null,
            message: `${key} is a select field (${lists.map((list) => list.collection).join(', ')} in app/schema.json) whose options are ${options.map((option) => `'${option}'`).join(', ')}; '${value}' isn't one, so the API refuses it. Use one of those, or add it to the options.`,
          });
        }
        const targets = relations.get(key);
        if (targets && value !== '' && !UUID_RE.test(value)) {
          const target = [...targets].join(' or ');
          warnings.push({
            file: path,
            line: lineAt(source, offset),
            column: null,
            message: `${key} links to a ${target} record, so it holds that record's id, not '${value}'. Read the ${target} records (useRecords('${[...targets][0]}')) and set ${key} to the chosen one's id.`,
          });
        }
      }
    }
  }
  return warnings;
}
