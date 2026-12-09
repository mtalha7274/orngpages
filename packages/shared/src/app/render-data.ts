import { type PublicRecord, sampleRecord, toPublicRecord } from './access';
import { exposesCreatedBy, resolveAccess } from './access-presets';
import { isPrivateField } from './fields';
import type { AppCollection, AppField, AppSchema } from './schema';
import { slugField } from './schema';
import type { AppSettings } from './settings';

/**
 * DYNAMIC-SITES-PLAN §5.4, DY2.2: what pages see of a site's data while they're prerendered. Only public records (the
 * collection's list rule passed for a visitor) with private fields stripped; it goes into the render once and the
 * kit's `useQuery` / `useRecord` / `<Price>` read it.
 */

export interface AppRenderData {
  currency: string;
  /** Every collection in the schema, with the records a visitor may list, in the collection's order. Owner-only
   * collections are present and empty. */
  collections: Record<string, PublicRecord[]>;
  /** Relation fields per collection (`products.category` → `categories`), so `where: { category: 'rings' }` can
   * match the related record's slug as well as its id. */
  relations: Record<string, Record<string, string>>;
  /** Each collection's slug field, when it has one. */
  slugFields: Record<string, string>;
}

/** One page per record (`/shop/:slug` → `/shop/silver-ring`). */
export interface RecordPageRef {
  /** The pattern in `app/schema.json`, which is also the key of the bundle's `recordPages`. */
  pattern: string;
  collection: string;
  record: PublicRecord;
}

/** Most records per collection a render includes (plan limits sit below this). */
export const MAX_RENDER_RECORDS = 1000;

export function relationsOf(schema: AppSchema): AppRenderData['relations'] {
  return Object.fromEntries(
    Object.entries(schema.collections).map(([name, collection]) => [
      name,
      Object.fromEntries(
        Object.entries(collection.fields).flatMap(([field, spec]) =>
          spec.type === 'relation' ? [[field, spec.to]] : [],
        ),
      ),
    ]),
  );
}

/** The path of a record's page, or null when it has no slug yet. */
export function slugFieldsOf(schema: AppSchema): AppRenderData['slugFields'] {
  return Object.fromEntries(
    Object.entries(schema.collections).flatMap(([name, collection]) => {
      const slug = slugField(collection);
      return slug ? [[name, slug[0]]] : [];
    }),
  );
}

export function recordPagePath(
  pattern: string,
  record: PublicRecord,
  collection: AppCollection,
): string | null {
  const slug = slugField(collection);
  const value = slug ? record[slug[0]] : null;
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    ? pattern.replace(':slug', value)
    : null;
}

/**
 * The build gate's data: two sample records per collection, so every page (record pages included) is rendered against
 * realistic values on every edit, with no database. A page that crashes on a product fails the build like any other
 * render error.
 */
export function sampleRenderData(
  schema: AppSchema,
  settings: AppSettings,
): { data: AppRenderData; recordPages: Record<string, RecordPageRef> } {
  const collections: Record<string, PublicRecord[]> = {};
  const recordPages: Record<string, RecordPageRef> = {};
  for (const [name, collection] of Object.entries(schema.collections)) {
    const slug = slugField(collection);
    const records = [1, 2].map((n) => {
      const sample = sampleRecord(collection);
      const data = { ...sample.data };
      if (slug) {
        data[slug[0]] = `sample-${name.replaceAll('_', '-')}-${n}`;
      }
      return toPublicRecord(collection, {
        id: `00000000-0000-7000-8000-00000000000${n}`,
        data,
        stock: sample.stock,
        createdAt: sample.createdAt,
        updatedAt: sample.updatedAt,
      });
    });
    collections[name] = records;
    if (collection.pages) {
      const path = recordPagePath(collection.pages.path, records[0]!, collection);
      if (path) {
        recordPages[path] = {
          pattern: collection.pages.path,
          collection: name,
          record: records[0]!,
        };
      }
    }
  }
  return {
    data: {
      currency: settings.currency,
      collections,
      relations: relationsOf(schema),
      slugFields: slugFieldsOf(schema),
    },
    recordPages,
  };
}

function fieldType(field: AppField): string {
  switch (field.type) {
    case 'integer':
    case 'number':
    case 'money':
    case 'stock':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'select':
      return field.options.map((option) => JSON.stringify(option)).join(' | ');
    case 'multiSelect':
      return `Array<${field.options.map((option) => JSON.stringify(option)).join(' | ')}>`;
    case 'images':
      return 'string[]';
    case 'relation':
      return field.many ? 'string[]' : 'string';
    case 'geo':
      return '{ lat: number; lng: number }';
    case 'json':
      return field.schema === 'product-options'
        ? 'Array<{ name: string; values: string[] }>'
        : field.schema === 'variant-options'
          ? 'Record<string, string>'
          : // BUILD-REVIEW J2: free JSON is loosely typed, so `.split` or `.map` on it isn't a refused write.
            'any';
    default:
      return 'string';
  }
}

function typeName(collection: string): string {
  return collection
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * DY2.2: `app.d.ts`, the types of every collection's public records, so `product.prise` (or a hidden field like
 * `product.cost`) fails the type check and the AI fixes it. Generated from `app/schema.json`; never stored (DY2.7
 * shows it in the file tree, read-only).
 */
export function appTypesDeclaration(schema: AppSchema): string {
  const lines = [
    '// Generated from app/schema.json. Read-only: edit app/schema.json instead.',
    "import '@orngpages/site-kit';",
    '',
  ];
  const entries: string[] = [];
  const resolved = resolveAccess(schema);
  for (const [name, collection] of Object.entries(resolved.collections)) {
    const type = typeName(name);
    // BUILDER-ENHANCEMENTS J1: the built-in fields every record has (the dating test paid $0.33 for these being hidden).
    lines.push(
      `/** ${collection.label} */`,
      `interface ${type} {`,
      '  id: string;',
      "  /** Built in, set by the platform (ISO date-times); sort: '-createdAt' is newest first. */",
      '  createdAt: string;',
      '  updatedAt: string;',
    );
    if (exposesCreatedBy(collection, resolved)) {
      lines.push(
        '  /** Built in: the user id (useAuth().user.id) of the visitor who added it; null if the owner did. */',
        '  createdBy: string | null;',
      );
    }
    for (const [fieldName, field] of Object.entries(collection.fields)) {
      if (
        isPrivateField(field) &&
        !(collection.kind === 'user-data' && !field.hidden && field.read)
      ) {
        continue;
      }
      const optional = field.required ? '' : '?';
      const doc = field.label ?? field.help;
      if (doc) {
        lines.push(`  /** ${doc.replaceAll('*/', '')} */`);
      }
      if (field.type === 'money') {
        lines.push('  /** Whole cents; show it with <Price value={…} />. */');
      }
      lines.push(
        `  ${fieldName}${optional}: ${fieldType(field)}${field.required ? '' : ' | null'};`,
      );
    }
    lines.push('}', '');
    entries.push(`    ${name}: ${type};`);
  }
  lines.push(
    "declare module '@orngpages/site-kit' {",
    '  interface AppCollections {',
    ...entries,
    '  }',
    '}',
    '',
  );
  return lines.join('\n');
}
