import {
  type AppCollection,
  type AppField,
  BUILT_IN_FIELDS,
  type JSON_FIELD_SCHEMAS,
  slugField,
  stockFieldName,
} from './schema';

/**
 * DYNAMIC-SITES-PLAN §4.1, DY2.3/DY2.5: checks and cleans record values against a collection's fields, for every way
 * records are written (the AI's records tools, the owner's Products screen, imports). Values are typed by the field;
 * a field of type `stock` goes to the typed column; slugs are made from their source field when empty.
 */

export const IMAGE_HOSTS = ['images.pexels.com'];
export const MAX_PRODUCT_OPTIONS = 3;
export const MAX_OPTION_VALUES = 30;

export interface RecordValues {
  /** Field values for `data` (everything but the stock field). */
  data: Record<string, unknown>;
  /** The stock column: a number, null (not tracked), or undefined (not given). */
  stock?: number | null;
}

export interface RecordProblem {
  field: string;
  message: string;
}

export interface CheckOptions {
  /** A partial update: only the given fields are checked; required fields may be left out. */
  partial: boolean;
  /** Where the site's own uploads are served from (`ASSETS_PUBLIC_BASE_URL`), so their URLs are accepted. */
  assetsBaseUrl?: string;
}

export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replaceAll(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A visitor's upload as `useUpload` returns it (`POST /_api/v1/files`), served by the site itself. */
export const APP_FILE_URL_RE =
  /^\/_api\/v1\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function imageUrl(value: unknown, options: CheckOptions): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  // Uploaded photos: refusing these made every profile photo fail to save (Meet Nearby, 2026-10-16).
  if (APP_FILE_URL_RE.test(value)) {
    return value;
  }
  if (value.length > 2000 || /\s/.test(value)) {
    return null;
  }
  // The platform's own uploads, checked before the https rule: development serves them over http, which made every
  // photo added in Cloud → Database fail to save ("must be uploaded images").
  if (options.assetsBaseUrl && value.startsWith(options.assetsBaseUrl.replace(/\/?$/, '/'))) {
    return value;
  }
  const host = /^https:\/\/([a-z0-9.-]+)(?::\d+)?(?:[/?#]\S*)?$/i.exec(value)?.[1]?.toLowerCase();
  return host && IMAGE_HOSTS.includes(host) ? value : null;
}

type Checked = { ok: true; value: unknown } | { ok: false; message: string };

function fail(message: string): Checked {
  return { ok: false, message };
}

function ok(clean: unknown): Checked {
  return { ok: true, value: clean };
}

/** One field's value, cleaned, or a problem in plain words. */
function checkValue(
  field: AppField,
  value: unknown,
  options: CheckOptions,
): { ok: true; value: unknown } | { ok: false; message: string } {
  const inRange = (number: number) => {
    const min = 'min' in field ? field.min : undefined;
    const max = 'max' in field ? field.max : undefined;
    if (min !== undefined && number < min) {
      return fail(`must be at least ${min}`);
    }
    if (max !== undefined && number > max) {
      return fail(`must be at most ${max}`);
    }
    return ok(number);
  };
  const text = (max: number | undefined) => {
    if (typeof value !== 'string') {
      return fail('must be text');
    }
    const trimmed = value.trim();
    if (max !== undefined && trimmed.length > max) {
      return fail(`must be at most ${max} characters`);
    }
    if ('min' in field && field.min !== undefined && trimmed.length < field.min) {
      return fail(`must be at least ${field.min} characters`);
    }
    return ok(trimmed);
  };
  switch (field.type) {
    case 'text':
      return text(field.max ?? 2000);
    case 'longText':
    case 'markdown':
      return text(field.max ?? 20_000);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
        ? inRange(value)
        : fail('must be a whole number');
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? inRange(value)
        : fail('must be a number');
    case 'money':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0
        ? inRange(value)
        : fail('must be a whole number of cents, 0 or more (1250 is $12.50)');
    case 'stock':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0
        ? ok(value)
        : fail('must be a whole number, 0 or more (or empty to not track stock)');
    case 'boolean':
      return typeof value === 'boolean' ? ok(value) : fail('must be true or false');
    case 'date':
      return typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value))
        ? ok(value)
        : fail('must be a date like 2026-10-14');
    case 'time':
      return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
        ? ok(value)
        : fail('must be a time like 09:30');
    case 'datetime':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value))
        ? ok(new Date(value).toISOString())
        : fail('must be a date and time');
    case 'select':
      return typeof value === 'string' && field.options.includes(value)
        ? ok(value)
        : fail(`must be one of: ${field.options.join(', ')}`);
    case 'multiSelect':
      return Array.isArray(value) &&
        value.every((item) => typeof item === 'string' && field.options.includes(item))
        ? ok([...new Set(value as string[])])
        : fail(`must be a list of: ${field.options.join(', ')}`);
    case 'email':
      return typeof value === 'string' && EMAIL_RE.test(value.trim()) && value.length <= 254
        ? ok(value.trim().toLowerCase())
        : fail('must be an email address');
    case 'phone':
      return typeof value === 'string' && /^[+\d][\d\s().-]{4,29}$/.test(value.trim())
        ? ok(value.trim())
        : fail('must be a phone number');
    case 'url':
      return typeof value === 'string' &&
        value.length <= 2000 &&
        (/^https:\/\/[^\s]+$/.test(value) || APP_FILE_URL_RE.test(value))
        ? ok(value)
        : fail('must be an https:// link or a platform file URL');
    case 'slug':
      return typeof value === 'string' && SLUG_RE.test(value) && value.length <= 80
        ? ok(value)
        : fail('must be lowercase words joined by dashes, like silver-ring');
    case 'geo': {
      const geo = value as { lat?: unknown; lng?: unknown } | null;
      return geo &&
        typeof geo.lat === 'number' &&
        typeof geo.lng === 'number' &&
        Math.abs(geo.lat) <= 90 &&
        Math.abs(geo.lng) <= 180
        ? ok({ lat: geo.lat, lng: geo.lng })
        : fail('must be { lat, lng }');
    }
    case 'relation':
      if (field.many) {
        return Array.isArray(value) &&
          value.length <= 100 &&
          value.every((id) => typeof id === 'string' && UUID_RE.test(id))
          ? ok([...new Set(value as string[])])
          : fail(`must be a list of ${field.to} ids`);
      }
      return typeof value === 'string' && UUID_RE.test(value)
        ? ok(value)
        : fail(`must be the id of one of the ${field.to}`);
    case 'image': {
      const url = imageUrl(value, options);
      if (url) return ok(url);
      return fail(
        typeof value === 'string' && value.startsWith(SEED_PHOTO_PREFIX)
          ? SEED_PHOTO_ON_SAVE
          : 'must be an uploaded image or a Pexels photo link',
      );
    }
    case 'images': {
      if (!Array.isArray(value)) {
        return fail('must be a list of image links');
      }
      if (value.length > (field.max ?? 20)) {
        return fail(`can have at most ${field.max ?? 20} images`);
      }
      const urls = value.map((item) => imageUrl(item, options));
      if (urls.every((url) => url !== null)) return ok(urls);
      return fail(
        value.some((item) => typeof item === 'string' && item.startsWith(SEED_PHOTO_PREFIX))
          ? SEED_PHOTO_ON_SAVE
          : 'must be uploaded images or Pexels photo links',
      );
    }
    case 'json':
      return checkJson(field.schema, value);
    default:
      return fail('has an unknown type');
  }
}

/** J4's `"pexels:<words>"` is found by code in app/seed.json only; a screen that saves one gets told so. */
const SEED_PHOTO_PREFIX = 'pexels:';
const SEED_PHOTO_ON_SAVE =
  'can\'t be "pexels:<words>": that only works in app/seed.json. Save a photo the person uploads (useUpload), or leave it out';
/** BQ1.2: the most a free-form JSON value may hold, as JSON text. */
const MAX_FREE_JSON_CHARS = 20_000;

function checkJson(
  schema: (typeof JSON_FIELD_SCHEMAS)[number] | undefined,
  value: unknown,
): { ok: true; value: unknown } | { ok: false; message: string } {
  if (schema === undefined) {
    let text: string | undefined;
    try {
      text = JSON.stringify(value);
    } catch {
      text = undefined;
    }
    return text !== undefined && text.length <= MAX_FREE_JSON_CHARS
      ? { ok: true, value }
      : { ok: false, message: `must be JSON of at most ${MAX_FREE_JSON_CHARS} characters` };
  }
  if (schema === 'product-options') {
    const options = value as { name?: unknown; values?: unknown }[];
    const valid =
      Array.isArray(options) &&
      options.length <= MAX_PRODUCT_OPTIONS &&
      options.every(
        (option) =>
          typeof option?.name === 'string' &&
          option.name.trim().length > 0 &&
          option.name.length <= 40 &&
          Array.isArray(option.values) &&
          option.values.length > 0 &&
          option.values.length <= MAX_OPTION_VALUES &&
          option.values.every(
            (item) => typeof item === 'string' && item.trim().length > 0 && item.length <= 40,
          ),
      );
    return valid
      ? {
          ok: true,
          value: options.map((option) => ({
            name: (option.name as string).trim(),
            values: [...new Set((option.values as string[]).map((item) => item.trim()))],
          })),
        }
      : {
          ok: false,
          message: `must be up to ${MAX_PRODUCT_OPTIONS} options like [{ "name": "Size", "values": ["S", "M"] }]`,
        };
  }
  const map = value as Record<string, unknown>;
  const valid =
    map !== null &&
    typeof map === 'object' &&
    !Array.isArray(map) &&
    Object.keys(map).length <= MAX_PRODUCT_OPTIONS &&
    Object.values(map).every((item) => typeof item === 'string' && item.length <= 40);
  return valid
    ? { ok: true, value: map }
    : { ok: false, message: 'must be the chosen option values, like { "Size": "M" }' };
}

/**
 * Checks `input` against the collection's fields. On create (`partial: false`) defaults are applied and required
 * fields must be there; an empty slug is made from its source field. Unknown fields are problems, so a typo never
 * silently drops a value.
 */
const BUILT_IN = new Set<string>(BUILT_IN_FIELDS);

export function checkRecordInput(
  collection: AppCollection,
  input: Record<string, unknown>,
  options: CheckOptions,
): { values: RecordValues; problems: RecordProblem[] } {
  const problems: RecordProblem[] = [];
  const data: Record<string, unknown> = {};
  const stockField = stockFieldName(collection);
  let stock: number | null | undefined;

  for (const name of Object.keys(input)) {
    // BUILDER-ENHANCEMENTS J1: the platform sets the built-in fields; a page that sends them (createdAt) isn't refused.
    if (!collection.fields[name] && !BUILT_IN.has(name)) {
      problems.push({
        field: name,
        message: `${collection.label} have no field "${name}" (fields: ${Object.keys(collection.fields).join(', ')})`,
      });
    }
  }
  for (const [name, field] of Object.entries(collection.fields)) {
    const given = Object.hasOwn(input, name);
    let value = given ? input[name] : undefined;
    if (!given && !options.partial && 'default' in field && field.default !== undefined) {
      value = field.default;
    }
    if (isEmpty(value)) {
      if (field.required && (!options.partial || given)) {
        problems.push({ field: name, message: `${field.label ?? name} is required` });
        continue;
      }
      if (given || (!options.partial && field.type !== 'slug')) {
        if (name === stockField) {
          stock = null;
        } else if (given) {
          data[name] = null;
        }
      }
      continue;
    }
    const checked = checkValue(field, value, options);
    if (!checked.ok) {
      problems.push({ field: name, message: `${field.label ?? name} ${checked.message}` });
      continue;
    }
    if (name === stockField) {
      stock = checked.value as number;
    } else {
      data[name] = checked.value;
    }
  }

  const slug = slugField(collection);
  if (slug && !options.partial && isEmpty(data[slug[0]])) {
    const source = slug[1].from ? data[slug[1].from] : undefined;
    const made = typeof source === 'string' ? slugify(source) : '';
    if (made) {
      data[slug[0]] = made;
    }
  }
  return { values: { data, ...(stock !== undefined ? { stock } : {}) }, problems };
}
