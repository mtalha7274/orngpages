import { SITE_MANIFEST_PATH } from '@repo/shared';
import {
  APP_SCHEMA_PATH,
  FIELD_NAME_RE,
  fixExistsLinks,
  fixForeignRuleSyntax,
  isIdFieldOf,
  JSON_FIELD_SCHEMAS,
  renameExistsFields,
  SYSTEM_FIELDS,
} from '@repo/shared/app';
import { backendModeOf } from '@repo/shared/backend';

/**
 * BUILDER-QUALITY-PLAN BQ1.1–BQ1.2: JSON files the AI writes are read leniently and the app schema's safe mistakes
 * are fixed before the build check, instead of failing the write and costing another slow call. Only unambiguous
 * fixes: anything else still fails the build with its diagnostics.
 */

const AUTH_PATH = 'app/auth.json';
const ACTIONS_PATH = 'app/actions.json';
const SETTINGS_PATH = 'app/settings.json';
/** Files whose `version` is always 1. */
const VERSIONED = new Set([APP_SCHEMA_PATH, AUTH_PATH, ACTIONS_PATH, SETTINGS_PATH]);
const STEP_OPS = ['query', 'assert', 'set', 'create', 'update', 'delete', 'if', 'each'] as const;
/** Ops whose bare value names a collection (`{"create": "bookings"}`). */
const COLLECTION_OPS = new Set(['query', 'create', 'update', 'delete']);
/** What models call a step's `value` (2026-10-18 benchmark: each tried in turn on one step). */
const VALUE_ALIASES = ['values', 'data', 'fields', 'record', 'body', 'payload', 'set', 'condition'];
const INPUT_TYPES: Record<string, 'string' | 'number' | 'boolean' | 'id'> = {
  string: 'string',
  text: 'string',
  str: 'string',
  textarea: 'string',
  email: 'string',
  url: 'string',
  phone: 'string',
  tel: 'string',
  date: 'string',
  datetime: 'string',
  time: 'string',
  select: 'string',
  number: 'number',
  int: 'number',
  integer: 'number',
  float: 'number',
  decimal: 'number',
  boolean: 'boolean',
  bool: 'boolean',
  id: 'id',
  uuid: 'id',
  ref: 'id',
  relation: 'id',
};
/** Keys an action may carry that only describe it; anything else unknown is left for the build to report. */
const ACTION_LABEL_KEYS = ['label', 'title', 'name', 'description'];
const SYSTEM = new Set<string>(SYSTEM_FIELDS);
/** BUILDER-ENHANCEMENTS J1: names a model gives the built-in fields; every record has these already (snake case too). */
const BUILT_IN_ALIASES = new Set(['created_at', 'updated_at', '_id']);
/** J7: access presets that need visitor accounts, so a collection with one and no `kind` is visitor data. */
const ACCOUNT_PRESET_RE =
  /^\s*(?:members|member|signed-?in|authenticated|own|mine|participants|between)\b/i;
const JSON_SCHEMAS = new Set<string>(JSON_FIELD_SCHEMAS);
const IMAGE_NAME_RE = /photo|image|picture|gallery|avatar/i;
/** Where a value ends, so a key or value on the next line after it is missing its comma. */
const VALUE_END_RE = /["}\]\deEl]$/;

/** Comments, trailing commas and missing commas between lines go; strings are copied untouched. */
function relaxedToStrict(text: string): string {
  let out = '';
  let index = 0;
  let newlineSinceValue = false;
  while (index < text.length) {
    const char = text[index]!;
    if (char === '"') {
      if (newlineSinceValue && VALUE_END_RE.test(out.trimEnd())) {
        out = `${out.trimEnd()},`;
      }
      let end = index + 1;
      while (end < text.length && text[end] !== '"') {
        end += text[end] === '\\' ? 2 : 1;
      }
      out += text.slice(index, end + 1);
      index = end + 1;
      newlineSinceValue = false;
      continue;
    }
    if (char === '/' && text[index + 1] === '/') {
      const end = text.indexOf('\n', index);
      index = end === -1 ? text.length : end;
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    if (char === '}' || char === ']') {
      out = out.trimEnd().replace(/,$/, '');
    } else if ((char === '{' || char === '[') && newlineSinceValue) {
      if (VALUE_END_RE.test(out.trimEnd())) {
        out = `${out.trimEnd()},`;
      }
    }
    if (char === '\n') {
      newlineSinceValue = true;
    } else if (!/\s/.test(char)) {
      newlineSinceValue = false;
    }
    out += char;
    index += 1;
  }
  return out.trimEnd().replace(/,$/, '');
}

function tryParse(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return null;
  }
}

/** BQ1.1: what JSON-like text a model wrote means, or null. Handles a BOM, a ```json fence, comments, trailing
 * commas, a missing comma at a line break, and a file written escaped (`{\"version\": 1}`) or as one JSON string. */
export function lenientJson(text: string): { value: unknown } | null {
  let body = text.replace(/^﻿/, '').trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(body);
  if (fenced) {
    body = fenced[1]!.trim();
  }
  const direct = tryParse(body) ?? tryParse(relaxedToStrict(body));
  if (direct && typeof direct.value === 'string') {
    return lenientJson(direct.value);
  }
  if (direct) {
    return direct;
  }
  if (/^[{[]\s*\\"/.test(body)) {
    const unescaped = tryParse(`"${body.replaceAll(/\r?\n/g, '\\n')}"`);
    if (unescaped && typeof unescaped.value === 'string') {
      return lenientJson(unescaped.value);
    }
  }
  return null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `user_profiles` → `User profiles`. */
function titleCase(name: string): string {
  const words = name.replaceAll(/[_-]+/g, ' ').trim();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** Whether a collection's `access` says visitors sign in to read or write (J7). */
function needsAccountsPreset(access: unknown): boolean {
  if (typeof access === 'string') return ACCOUNT_PRESET_RE.test(access);
  return (
    isObject(access) &&
    [access.read, access.write].some(
      (preset) => typeof preset === 'string' && ACCOUNT_PRESET_RE.test(preset),
    )
  );
}

/**
 * J7 (forensics: `exists('matches', 'matchId', …)` was refused): in a related rule, `<target>Id` means the target's
 * own `id` when the target has no field of that name.
 */
function fixExistsAliases(
  collections: Record<string, unknown>,
  source: string,
  renamed: Set<string>,
): string {
  return renameExistsFields(source, (target, field) => {
    const other = collections[target];
    if (field === 'id' || !isObject(other) || !isObject(other.fields) || field in other.fields) {
      return null;
    }
    if (!isIdFieldOf(target, field)) {
      return null;
    }
    renamed.add(`exists('${target}', '${field}', …)`);
    return 'id';
  });
}

/**
 * BUILD-REVIEW (the dating test's `exists('matches', 'matchId', 'aId', auth.id)`): the short form names the field of
 * this record that points at the target, with no value. It means the target record with that id.
 */
function fixExistsShortForm(
  collections: Record<string, unknown>,
  own: Record<string, unknown>,
  operation: string,
  source: string,
  linked: Set<string>,
): string {
  return fixExistsLinks(source, (target, field) => {
    const other = collections[target];
    const mine = own[field];
    if (
      field === 'id' ||
      !isObject(other) ||
      !isObject(other.fields) ||
      field in other.fields ||
      !isObject(mine) ||
      !(isIdFieldOf(target, field) || (mine.type === 'relation' && mine.to === target))
    ) {
      return null;
    }
    linked.add(`exists('${target}', '${field}', …)`);
    // A create rule has no record yet: the value is the one being saved.
    return operation === 'create' ? `data.${field}` : field;
  });
}

/** `photo_url` → `photoUrl`, `Due-Date` → `dueDate`; null when that still isn't a field name. */
function camelFieldName(name: string): string | null {
  const camel = name
    .replaceAll(/[_\s-]+([a-zA-Z0-9])/g, (_, letter: string) => letter.toUpperCase())
    .replaceAll(/[_\s-]+/g, '');
  const fixed = `${camel.charAt(0).toLowerCase()}${camel.slice(1)}`;
  return FIELD_NAME_RE.test(fixed) ? fixed : null;
}

/** The field names in a collection that aren't camelCase, renamed (keys, titleField, unique, slug `from`, rules). */
function fixFieldNames(collection: Record<string, unknown>, renamed: Map<string, string>): boolean {
  if (!isObject(collection.fields)) {
    return false;
  }
  const names = new Map<string, string>();
  for (const name of Object.keys(collection.fields)) {
    const fixed = FIELD_NAME_RE.test(name) ? null : camelFieldName(name);
    if (fixed && !(fixed in collection.fields) && ![...names.values()].includes(fixed)) {
      names.set(name, fixed);
    }
  }
  if (names.size === 0) {
    return false;
  }
  const rename = (name: unknown) => (typeof name === 'string' ? (names.get(name) ?? name) : name);
  collection.fields = Object.fromEntries(
    Object.entries(collection.fields).map(([name, field]) => {
      if (isObject(field) && field.from !== undefined) {
        field.from = rename(field.from);
      }
      return [rename(name) as string, field];
    }),
  );
  collection.titleField = rename(collection.titleField);
  if (collection.titleField === undefined) {
    delete collection.titleField;
  }
  if (Array.isArray(collection.unique)) {
    collection.unique = collection.unique.map((group) =>
      Array.isArray(group) ? group.map(rename) : group,
    );
  }
  const inRule = (source: unknown) => {
    if (typeof source !== 'string') return source;
    let out = source;
    for (const [from, to] of names) {
      out = out.replaceAll(new RegExp(`\\b${from}\\b`, 'g'), to);
    }
    return out;
  };
  if (isObject(collection.rules)) {
    for (const [operation, source] of Object.entries(collection.rules)) {
      collection.rules[operation] = inRule(source);
    }
  }
  for (const field of Object.values(collection.fields as Record<string, unknown>)) {
    if (isObject(field)) {
      for (const permission of ['read', 'write'] as const) {
        if (field[permission] !== undefined) field[permission] = inRule(field[permission]);
      }
    }
  }
  for (const [from, to] of names) {
    renamed.set(from, to);
  }
  return true;
}

/**
 * BQ1.2: the schema's safe mistakes, fixed in place. Whether anything changed. `notes` gets one line per fix the model
 * should know about (BUILDER-ENHANCEMENTS J1: a fix is never silent).
 */
export function fixAppSchema(schema: unknown, notes: string[] = []): boolean {
  if (!isObject(schema) || !isObject(schema.collections)) {
    return false;
  }
  let changed = false;
  const builtIns = new Map<string, string[]>();
  const aliases = new Set<string>();
  const linked = new Set<string>();
  const foreign = new Set<string>();
  const camelCased = new Map<string, string>();
  if (schema.version === undefined) {
    schema.version = 1;
    changed = true;
  }
  for (const [name, collection] of Object.entries(schema.collections)) {
    if (!isObject(collection)) {
      continue;
    }
    if (typeof collection.label !== 'string' || collection.label.trim() === '') {
      collection.label = titleCase(name);
      changed = true;
    }
    // J7: an access preset written as the rules (`"rules": "members"`) or inside them.
    if (typeof collection.rules === 'string' && collection.access === undefined) {
      collection.access = collection.rules;
      delete collection.rules;
      changed = true;
    }
    if (
      isObject(collection.rules) &&
      collection.rules.access !== undefined &&
      collection.access === undefined
    ) {
      collection.access = collection.rules.access;
      delete collection.rules.access;
      changed = true;
    }
    if (collection.kind === undefined && needsAccountsPreset(collection.access)) {
      collection.kind = 'user-data';
      changed = true;
    }
    // Field names first, so the rules below already use the camelCase names.
    if (fixFieldNames(collection, camelCased)) {
      changed = true;
    }
    const collections = schema.collections;
    const own = isObject(collection.fields) ? collection.fields : {};
    const rewrite = (source: unknown, operation: string): unknown => {
      if (typeof source !== 'string') {
        return source;
      }
      const plain = fixForeignRuleSyntax(source);
      if (plain !== source) {
        foreign.add(`"${source}" is now "${plain}"`);
      }
      return fixExistsAliases(
        collections,
        fixExistsShortForm(collections, own, operation, plain, linked),
        aliases,
      );
    };
    if (isObject(collection.rules)) {
      for (const [operation, source] of Object.entries(collection.rules)) {
        const fixed = rewrite(source, operation);
        if (fixed !== source) {
          collection.rules[operation] = fixed;
          changed = true;
        }
      }
    }
    // BQ9 (third run): `actionAccess` sits next to `rules`, not inside them.
    if (
      isObject(collection.rules) &&
      collection.rules.actionAccess !== undefined &&
      collection.actionAccess === undefined
    ) {
      collection.actionAccess = collection.rules.actionAccess;
      delete collection.rules.actionAccess;
      changed = true;
    }
    if (!isObject(collection.fields)) {
      continue;
    }
    const fields = collection.fields;
    for (const [fieldName, field] of Object.entries(fields)) {
      // Every record has these already (J1: mapped to the built-in, and said so).
      if (SYSTEM.has(fieldName) || BUILT_IN_ALIASES.has(fieldName)) {
        delete fields[fieldName];
        builtIns.set(fieldName, [...(builtIns.get(fieldName) ?? []), name]);
        changed = true;
        continue;
      }
      if (!isObject(field)) {
        continue;
      }
      for (const permission of ['read', 'write'] as const) {
        const fixed = rewrite(field[permission], permission === 'read' ? 'view' : 'update');
        if (fixed !== field[permission]) {
          field[permission] = fixed;
          changed = true;
        }
      }
      if (field.type === 'json' && !JSON_SCHEMAS.has(String(field.schema))) {
        // A free list: photos become an images field; anything else is free-form JSON.
        if (
          IMAGE_NAME_RE.test(`${fieldName} ${typeof field.label === 'string' ? field.label : ''}`)
        ) {
          field.type = 'images';
        }
        delete field.schema;
        changed = true;
      }
      if ((field.type === 'json' || field.type === 'stock') && field.required !== undefined) {
        delete field.required;
        changed = true;
      }
      if (
        field.type === 'select' &&
        field.default !== undefined &&
        !(Array.isArray(field.options) && field.options.includes(field.default))
      ) {
        delete field.default;
        changed = true;
      }
    }
    if (typeof collection.titleField === 'string' && !(collection.titleField in fields)) {
      const firstText = Object.entries(fields).find(
        ([, field]) => isObject(field) && field.type === 'text',
      )?.[0];
      if (firstText) {
        collection.titleField = firstText;
      } else {
        delete collection.titleField;
      }
      changed = true;
    }
  }
  for (const [field, collections] of builtIns) {
    const builtIn =
      field === 'created_at'
        ? 'createdAt'
        : field === 'updated_at'
          ? 'updatedAt'
          : field === '_id'
            ? 'id'
            : field;
    notes.push(
      ['id', 'createdAt', 'updatedAt'].includes(builtIn)
        ? `app/schema.json: "${field}" taken out of ${collections.join(', ')}: every record has id, createdAt and updatedAt built in (and createdBy on members-only data); read ${builtIn} on the record and sort with '-createdAt'.`
        : `app/schema.json: "${field}" taken out of ${collections.join(', ')}: it's reserved for the platform; use another name.`,
    );
  }
  if (aliases.size > 0) {
    notes.push(
      `app/schema.json: ${[...aliases].join(', ')} means the record's own id, so the rule now says 'id'.`,
    );
  }
  if (linked.size > 0) {
    notes.push(
      `app/schema.json: ${[...linked].join(', ')} names the record this one points at, so the rule now says exists(collection, 'id', <that field>, …): fields and values always come in pairs.`,
    );
  }
  if (foreign.size > 0) {
    notes.push(
      `app/schema.json: rules are written our way (auth.id, data.<field>, ==): ${[...foreign].join('; ')}.`,
    );
  }
  if (camelCased.size > 0) {
    notes.push(
      `app/schema.json: field names are camelCase, so ${[...camelCased].map(([from, to]) => `${from} is now ${to}`).join(', ')}; use these names in pages and app/seed.json.`,
    );
  }
  return changed;
}

/** Names an action's expressions read that aren't steps: the call's input, the caller, the time, an `each` item. */
const ACTION_SCOPE = new Set(['input', 'auth', 'now', 'item']);
/** What models write for "the person running this action", carried over from the seed's `$me` (dating test
 * 2026-11-10: `"fromUserId": "$me"` saved the text "$me", so nobody's like was ever found again). */
const PERSON_TOKENS = new Set(['$me', '$user', '$userId', '$user.id', '$auth.id', '$currentUser']);

/** The expression with each person token as `{"$ref":"auth.id"}`, and the `$ref` heads it reads into `refs`. */
function fixActionExpression(
  value: unknown,
  refs: Set<string>,
): { value: unknown; changed: boolean } {
  if (typeof value === 'string') {
    return PERSON_TOKENS.has(value)
      ? { value: { $ref: 'auth.id' }, changed: true }
      : { value, changed: false };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const items = value.map((item) => {
      const fixed = fixActionExpression(item, refs);
      changed ||= fixed.changed;
      return fixed.value;
    });
    return { value: items, changed };
  }
  if (!isObject(value)) {
    return { value, changed: false };
  }
  if (typeof value.$ref === 'string') {
    refs.add(value.$ref.split('.')[0]!);
    return { value, changed: false };
  }
  let changed = false;
  for (const [key, item] of Object.entries(value)) {
    const fixed = fixActionExpression(item, refs);
    if (fixed.changed) {
      value[key] = fixed.value;
      changed = true;
    }
  }
  return { value, changed };
}

/**
 * Two mistakes that save fine and quietly break an action at run time, each fixed with a note: a person token
 * (`"$me"`) where the caller's id goes, and a step read by its name (`{"$ref":"back.length"}`) that has no `as`, so
 * its result was never kept and the read is always empty.
 */
function fixActionReads(name: string, action: Record<string, unknown>, notes: string[]): boolean {
  const steps = isObject(action.steps) ? action.steps : {};
  const refs = new Set<string>();
  let tokens = false;
  for (const step of Object.values(steps)) {
    if (!isObject(step)) continue;
    for (const key of ['value', 'where', 'id'] as const) {
      if (step[key] === undefined) continue;
      const fixed = fixActionExpression(step[key], refs);
      if (fixed.changed) {
        step[key] = fixed.value;
        tokens = true;
      }
    }
  }
  if (action.result !== undefined) {
    const fixed = fixActionExpression(action.result, refs);
    if (fixed.changed) {
      action.result = fixed.value;
      tokens = true;
    }
  }
  if (tokens) {
    notes.push(
      `app/actions.json: "${name}" used a person token like "$me" (that's only for app/seed.json); in an action the caller's id is {"$ref":"auth.id"}, written in for you.`,
    );
  }
  const kept = new Set(
    Object.values(steps).flatMap((step) =>
      isObject(step) && typeof step.as === 'string' ? [step.as] : [],
    ),
  );
  const named: string[] = [];
  for (const ref of refs) {
    const step = steps[ref];
    if (ACTION_SCOPE.has(ref) || kept.has(ref) || !isObject(step) || step.as !== undefined)
      continue;
    if (!/^[a-z][a-zA-Z0-9_]{0,39}$/.test(ref)) continue;
    step.as = ref;
    named.push(ref);
  }
  if (named.length > 0) {
    notes.push(
      `app/actions.json: "${name}" read ${named.map((ref) => `"${ref}"`).join(', ')} by step name, but a step's result is kept only under its "as"; added "as": "<step name>" to ${named.length === 1 ? 'that step' : 'those steps'}.`,
    );
  }
  return tokens || named.length > 0;
}

/**
 * BQ9 (2026-10-18 benchmark: nine refused writes on one step): the safe mistakes in app/actions.json. An op written
 * as a key (`{"assert": …}`, `{"create": "bookings"}`), the step's value under another name (`fields`, `data`,
 * `values`…), an input type with a form's name (`text`, `email`, `integer`) and a describing label on an action.
 * Also `fixActionReads` (person tokens, steps read by name without `as`), which leave a note.
 */
export function fixAppActions(file: unknown, notes: string[] = []): boolean {
  if (!isObject(file) || !isObject(file.actions)) {
    return false;
  }
  let changed = false;
  for (const [actionName, action] of Object.entries(file.actions)) {
    if (!isObject(action)) {
      continue;
    }
    for (const key of ACTION_LABEL_KEYS) {
      if (key in action) {
        delete action[key];
        changed = true;
      }
    }
    if (isObject(action.input)) {
      for (const [name, declared] of Object.entries(action.input)) {
        const type = isObject(declared) ? declared.type : declared;
        const mapped = typeof type === 'string' ? INPUT_TYPES[type.toLowerCase()] : undefined;
        if (mapped && mapped !== declared) {
          action.input[name] = mapped;
          changed = true;
        }
      }
    }
    for (const step of isObject(action.steps) ? Object.values(action.steps) : []) {
      if (!isObject(step)) {
        continue;
      }
      const op =
        typeof step.op === 'string' && (STEP_OPS as readonly string[]).includes(step.op)
          ? step.op
          : STEP_OPS.find((name) => name in step);
      if (!op) {
        continue;
      }
      if (step.op !== op) {
        step.op = op;
        changed = true;
      }
      if (op in step) {
        const given = step[op];
        delete step[op];
        if (COLLECTION_OPS.has(op) && typeof given === 'string' && step.collection === undefined) {
          step.collection = given;
        } else if (step.value === undefined) {
          step.value = given;
        }
        changed = true;
      }
      const alias = VALUE_ALIASES.find((key) => key in step && key !== op);
      if (alias && step.value === undefined && op !== 'query' && op !== 'delete') {
        step.value = step[alias];
        delete step[alias];
        changed = true;
      }
    }
    if (fixActionReads(actionName, action, notes)) {
      changed = true;
    }
  }
  return changed;
}

/** BQ9: app/auth.json's safe mistakes: "owner" as a role (it's reserved), a default role that isn't declared, and
 * sign-in settings with a value the platform doesn't have (they go back to the default). */
export function fixAppAuth(auth: unknown): boolean {
  if (!isObject(auth)) {
    return false;
  }
  let changed = false;
  if (typeof auth.signup === 'boolean') {
    auth.signup = auth.signup ? 'open' : 'closed';
    changed = true;
  }
  if (
    auth.previewSignIn !== undefined &&
    !['instant', 'email'].includes(auth.previewSignIn as string)
  ) {
    delete auth.previewSignIn;
    changed = true;
  }
  if (Array.isArray(auth.roles)) {
    const roles = auth.roles.filter((role) => role !== 'owner');
    if (roles.length !== auth.roles.length) {
      auth.roles = roles.length > 0 ? roles : ['member'];
      changed = true;
    }
  }
  const roles = Array.isArray(auth.roles) ? (auth.roles as unknown[]) : ['member'];
  if (auth.defaultRole !== undefined && !roles.includes(auth.defaultRole)) {
    auth.defaultRole = roles[0] ?? 'member';
    changed = true;
  }
  return changed;
}

function needsAccounts(schema: unknown): boolean {
  return (
    isObject(schema) &&
    isObject(schema.collections) &&
    Object.values(schema.collections).some(
      (collection) => isObject(collection) && collection.kind === 'user-data',
    )
  );
}

const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** BQ1.1–BQ1.2: the changed JSON files, read leniently and fixed in place. A schema with visitor data and no
 * `app/auth.json` gets the default sign-in settings. Returns the paths it touched. */
export function fixJsonFiles(
  files: Map<string, string>,
  changed: Iterable<string>,
  /** CODE-EXPORT-PLAN CE1.13.4: files the owner locked from the AI are never changed. */
  isLocked: (path: string) => boolean = () => false,
  /** J1: what the fixes changed that the model should be told (one line each). */
  notes: string[] = [],
): string[] {
  const fixed: string[] = [];
  for (const path of changed) {
    const raw = files.get(path);
    if (raw === undefined || !path.endsWith('.json') || isLocked(path)) {
      continue;
    }
    const strict = tryParse(raw);
    const parsed = strict ?? lenientJson(raw);
    if (!parsed) {
      continue;
    }
    const value = parsed.value;
    const versionFixed =
      VERSIONED.has(path) &&
      isObject(value) &&
      value.version !== 1 &&
      Number(value.version ?? 1) === 1;
    if (versionFixed) {
      value.version = 1;
    }
    const schemaFixed =
      (path === APP_SCHEMA_PATH && fixAppSchema(value, notes)) ||
      (path === ACTIONS_PATH && fixAppActions(value, notes)) ||
      (path === AUTH_PATH && fixAppAuth(value));
    if (!strict || schemaFixed || versionFixed) {
      files.set(path, pretty(parsed.value));
      fixed.push(path);
    }
    if (
      path === APP_SCHEMA_PATH &&
      !files.has(AUTH_PATH) &&
      !isLocked(AUTH_PATH) &&
      // EXTERNAL-BACKEND-PLAN EB3.1: visitors' accounts are Supabase's there.
      backendModeOf(files) === 'built-in' &&
      needsAccounts(parsed.value)
    ) {
      files.set(AUTH_PATH, pretty({ version: 1 }));
      fixed.push(AUTH_PATH);
    }
  }
  if (
    !isLocked(SITE_MANIFEST_PATH) &&
    dropSchemaRecordPages(files) &&
    !fixed.includes(SITE_MANIFEST_PATH)
  ) {
    fixed.push(SITE_MANIFEST_PATH);
  }
  return fixed;
}

/**
 * BQ9 (third run, 2026-10-18): a store's product page listed in site.json as well as in app/schema.json, where record
 * pages live (`"pages": { "path": "/shop/:slug", "file": … }`). The build refused it twice. Whether site.json changed.
 */
function dropSchemaRecordPages(files: Map<string, string>): boolean {
  const schema = lenientJson(files.get(APP_SCHEMA_PATH) ?? '')?.value;
  const manifest = lenientJson(files.get(SITE_MANIFEST_PATH) ?? '')?.value;
  if (!isObject(schema) || !isObject(schema.collections) || !isObject(manifest)) {
    return false;
  }
  const recordPages = new Set(
    Object.values(schema.collections).flatMap((collection) =>
      isObject(collection) &&
      isObject(collection.pages) &&
      typeof collection.pages.path === 'string'
        ? [collection.pages.path]
        : [],
    ),
  );
  if (!Array.isArray(manifest.pages) || recordPages.size === 0) {
    return false;
  }
  const pages = manifest.pages.filter(
    (page) => !(isObject(page) && typeof page.path === 'string' && recordPages.has(page.path)),
  );
  if (pages.length === manifest.pages.length) {
    return false;
  }
  manifest.pages = pages;
  files.set(SITE_MANIFEST_PATH, pretty(manifest));
  return true;
}
