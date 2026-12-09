import type { RuleOperation } from './rules/check';
import { evaluateRule, type RuleRecord } from './rules/evaluate';
import { loadRule } from './rules/index';
import type { RuleExpr } from './rules/parse';
import {
  type AppCollection,
  type AppField,
  type AppSchema,
  isPrivateField,
  ruleSource,
  stockFieldName,
} from './schema';

/**
 * DYNAMIC-SITES-PLAN §4.3, DY1.6: access tests generated from `app/schema.json`, run by the build gate on every change,
 * so an unsafe schema never saves and never publishes. Failures read like build errors, for the AI to fix. Plus the
 * access report the owner sees, in plain words.
 */

/** Field names that usually hold someone's personal details. Such a field in a collection anyone can read must be
 * marked `personal` or `hidden`. (`name` alone is a product's name, so it isn't on the list.) */
const PERSONAL_NAME_RE =
  /^(?:customer|buyer|contact|client|full|first|last|middle|guest|member|user|owner|patient)Name$|address|street|postcode|postalCode|zip(?:Code)?$|phone|mobile|email|birth|dob$|passport|ssn$|taxId/i;

/** A record as pages and the App API see it: `id` (and the built-in times), then public fields only. */
export type PublicRecord = { id: string } & Record<string, unknown>;

export interface AccessFailure {
  collection: string;
  field?: string;
  message: string;
}

export interface AccessReport {
  /** Collections anyone can see, with the rule that filters them (`null`: all records). */
  public: { collection: string; label: string; filter: string | null }[];
  /** Collections only the owner can see. */
  ownerOnly: { collection: string; label: string }[];
  /** Fields of public collections that stay private ("Products: cost"). */
  privateFields: { collection: string; label: string; field: string }[];
}

export interface AccessTestResult {
  failures: AccessFailure[];
  report: AccessReport;
}

const VISITOR = { isOwner: false, now: new Date('2030-01-01T00:00:00Z') };
const WRITES: RuleOperation[] = ['create', 'update', 'delete'];

/** A record with every field filled, to run rules and the serializer against. */
export function sampleRecord(collection: AppCollection): RuleRecord {
  const data: Record<string, unknown> = {};
  let stock: number | null = null;
  for (const [name, field] of Object.entries(collection.fields)) {
    if (field.type === 'stock') {
      stock = 5;
      continue;
    }
    data[name] = sampleValue(field);
  }
  return {
    id: '00000000-0000-7000-8000-000000000001',
    data,
    stock,
    createdAt: VISITOR.now,
    updatedAt: VISITOR.now,
    createdBy: null,
  };
}

function sampleValue(field: AppField): unknown {
  switch (field.type) {
    case 'integer':
    case 'money':
      return 1200;
    case 'number':
      return 12.5;
    case 'boolean':
      return true;
    case 'date':
      return '2030-01-01';
    case 'time':
      return '09:00';
    case 'datetime':
      return '2030-01-01T09:00:00.000Z';
    case 'select':
      return field.options[0];
    case 'multiSelect':
      return [field.options[0]];
    case 'email':
      return 'someone@example.com';
    case 'phone':
      return '+15555550100';
    case 'url':
      return 'https://example.com';
    case 'json':
      return {};
    case 'geo':
      return { lat: 40.7, lng: -74 };
    case 'relation':
      return field.many
        ? ['00000000-0000-7000-8000-000000000002']
        : '00000000-0000-7000-8000-000000000002';
    case 'images':
      return ['https://images.pexels.com/photos/1/sample.jpeg'];
    default:
      return 'sample';
  }
}

/**
 * The only way a record leaves the owner side (pages, the App API, caches): hidden and personal fields stripped, the
 * typed stock column folded back in under its field name.
 */
export function toPublicRecord(
  collection: AppCollection,
  record: Pick<RuleRecord, 'id' | 'data' | 'stock'> &
    Partial<Pick<RuleRecord, 'createdAt' | 'updatedAt'>> & { slug?: string | null },
): PublicRecord {
  const out: PublicRecord = { id: record.id };
  // BUILDER-ENHANCEMENTS J1: every record's built-in times, as the generated types promise (ISO date-times).
  for (const key of ['createdAt', 'updatedAt'] as const) {
    const value = record[key];
    if (value !== undefined) out[key] = value instanceof Date ? value.toISOString() : value;
  }
  const stockField = stockFieldName(collection);
  for (const [name, field] of Object.entries(collection.fields)) {
    if (isPrivateField(field)) {
      continue;
    }
    if (name === stockField) {
      out[name] = record.stock;
    } else if (record.data[name] !== undefined) {
      out[name] = record.data[name];
    }
  }
  return out;
}

/** `owner` and `false` deny every visitor; anything else may let some through. */
function mayAllowVisitors(expr: RuleExpr): boolean {
  switch (expr.kind) {
    case 'literal':
      return expr.value !== false && expr.value !== null;
    case 'owner':
      return false;
    case 'and':
      return mayAllowVisitors(expr.left) && mayAllowVisitors(expr.right);
    case 'or':
      return mayAllowVisitors(expr.left) || mayAllowVisitors(expr.right);
    default:
      return true;
  }
}

export function runAccessTests(schema: AppSchema): AccessTestResult {
  const failures: AccessFailure[] = [];
  const report: AccessReport = { public: [], ownerOnly: [], privateFields: [] };

  for (const [name, collection] of Object.entries(schema.collections)) {
    const sample = sampleRecord(collection);

    // Visitors never add, change or remove records in the first slice (price, stock and every readonly field).
    for (const operation of WRITES) {
      const rule = loadRule(ruleSource(collection, operation, schema), operation, collection);
      if (evaluateRule(rule, collection, sample, VISITOR) && collection.kind !== 'user-data') {
        failures.push({
          collection: name,
          message: `Visitors could ${operation} ${collection.label.toLowerCase()}. Set rules.${operation} to "owner".`,
        });
      }
    }

    const list = loadRule(ruleSource(collection, 'list', schema), 'list', collection);
    const view = loadRule(ruleSource(collection, 'view', schema), 'view', collection);
    const isPublic =
      collection.kind === 'user-data'
        ? evaluateRule(list, collection, sample, VISITOR) ||
          evaluateRule(view, collection, sample, VISITOR)
        : mayAllowVisitors(list) || mayAllowVisitors(view);
    if (!isPublic) {
      report.ownerOnly.push({ collection: name, label: collection.label });
      continue;
    }
    const listSource = ruleSource(collection, 'list', schema);
    report.public.push({
      collection: name,
      label: collection.label,
      filter: listSource.trim() === 'true' ? null : listSource,
    });

    for (const [fieldName, field] of Object.entries(collection.fields)) {
      if (isPrivateField(field)) {
        report.privateFields.push({
          collection: name,
          label: collection.label,
          field: field.label ?? fieldName,
        });
        continue;
      }
      if (field.personal !== false && PERSONAL_NAME_RE.test(fieldName)) {
        failures.push({
          collection: name,
          field: fieldName,
          message: `Anyone can see ${collection.label.toLowerCase()}, and "${fieldName}" looks like personal details. Mark it "personal": true (or "hidden": true), or make the collection's list and view rules "owner".`,
        });
      }
    }

    // The serializer itself: nothing private may leave, whatever the field types.
    const published = toPublicRecord(collection, sample);
    for (const [fieldName, field] of Object.entries(collection.fields)) {
      if (isPrivateField(field) && fieldName in published) {
        failures.push({
          collection: name,
          field: fieldName,
          message: `Internal error: "${fieldName}" would be sent to visitors. This is a platform bug; report it.`,
        });
      }
    }
  }
  return { failures, report };
}

function joinWords(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** "Anyone can see: Products (when active == true) and Categories. Only you can see: cost of products." */
export function accessReportText(report: AccessReport): string {
  const parts: string[] = [];
  if (report.public.length > 0) {
    parts.push(
      `Anyone can see: ${joinWords(report.public.map((entry) => (entry.filter ? `${entry.label} (when ${entry.filter})` : entry.label)))}.`,
    );
  }
  const onlyYou = [
    ...report.ownerOnly.map((entry) => entry.label),
    ...report.privateFields.map(
      (entry) => `${entry.field.toLowerCase()} of ${entry.label.toLowerCase()}`,
    ),
  ];
  if (onlyYou.length > 0) {
    parts.push(`Only you can see: ${joinWords(onlyYou)}.`);
  }
  return parts.join(' ');
}
