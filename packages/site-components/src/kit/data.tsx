import { type KitRecord, useKit } from './context';
import { formatMoney } from './money';

/**
 * DYNAMIC-SITES-PLAN §6, DY2.2: reading the site's data while a page is prerendered. Records come from the site's
 * collections (`app/schema.json`), already filtered by each collection's rules and stripped of private fields.
 *
 * `AppCollections` is filled in by the site's generated `app.d.ts`, so `useQuery('products')` returns typed products
 * and a misspelt field fails the type check.
 */

// oxlint-disable-next-line typescript/no-empty-interface -- augmented by each site's generated app.d.ts
export interface AppCollections {}

type Known = keyof AppCollections;
/** A collection name from `app/schema.json`. */
export type CollectionName = [Known] extends [never] ? string : Known;
/** A record of that collection, with its public fields. */
export type RecordOf<K> = K extends Known ? AppCollections[K] : KitRecord;

type FieldOf<K> = Extract<keyof RecordOf<K>, string>;

export interface QueryOptions<K> {
  /** Only records whose fields equal these values. A relation field also matches the related record's slug
   * (`{ category: 'rings' }`). */
  where?: { [F in FieldOf<K>]?: string | number | boolean | null };
  /** `position` (the order the owner set; the default), a field name (A to Z, low to high), or `-field` for the
   * reverse. */
  sort?: 'position' | FieldOf<K> | `-${FieldOf<K>}`;
  limit?: number;
}

function useCollectionRecords(collection: string): KitRecord[] {
  const { data } = useKit();
  if (!data) {
    // The site has no data yet (or this is the in-browser preview): render as an empty collection.
    return [];
  }
  const records = data.collections[collection];
  if (!records) {
    throw new Error(
      `There is no collection "${collection}" in app/schema.json (collections: ${Object.keys(data.collections).join(', ') || 'none'})`,
    );
  }
  return records;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function compare(a: unknown, b: unknown): number {
  if (a === b) {
    return 0;
  }
  if (a === null || a === undefined) {
    return 1;
  }
  if (b === null || b === undefined) {
    return -1;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  return asText(a).localeCompare(asText(b));
}

/** The records of a collection a visitor may see, e.g. `useQuery('products', { where: { featured: true } })`. */
/**
 * `useQuery`'s list, which also has `useRecords`' shape (BUILDER-QUALITY-PLAN BQ9, 2026-10-18 benchmark: models read
 * `const { records, loading } = useQuery('menu')` out of habit, and the build refused it three times in one run). The
 * records are there at once (they come with the page), so it's never loading and has no error or more pages. `data` is
 * the same list for `const { data } = useQuery(…)`, React Query's habit (the third run, 2026-10-18).
 */
export type QueryResult<K extends CollectionName> = RecordOf<K>[] & {
  readonly records: RecordOf<K>[];
  readonly data: RecordOf<K>[];
  readonly loading: false;
  readonly error: null;
  readonly hasMore: false;
  readonly refresh: () => void;
};

export function useQuery<K extends CollectionName>(
  collection: K,
  options: QueryOptions<K> = {},
): QueryResult<K> {
  const { data } = useKit();
  let records = useCollectionRecords(collection);
  const where = Object.entries(options.where ?? {});
  if (where.length > 0) {
    const relations = data?.relations[collection] ?? {};
    records = records.filter((record) =>
      where.every(([field, wanted]) => {
        const value = record[field] ?? null;
        if (value === wanted) {
          return true;
        }
        const target = relations[field];
        if (!target || typeof value !== 'string' || typeof wanted !== 'string') {
          return false;
        }
        const slugField = data?.slugFields[target];
        const related = data?.collections[target]?.find((candidate) => candidate.id === value);
        return related !== undefined && slugField !== undefined && related[slugField] === wanted;
      }),
    );
  }
  const sort = options.sort ?? 'position';
  if (sort !== 'position') {
    const field = sort.startsWith('-') ? sort.slice(1) : sort;
    const direction = sort.startsWith('-') ? -1 : 1;
    records = records.toSorted((a, b) => direction * compare(a[field], b[field]));
  }
  if (options.limit !== undefined) {
    records = records.slice(0, Math.max(0, options.limit));
  }
  // A copy (the page's data is shared), with the extra names out of sight: not enumerable, so equality, spreading and
  // JSON see a plain list.
  const list = [...records] as RecordOf<K>[];
  return Object.defineProperties(list, {
    records: { value: list },
    data: { value: list },
    loading: { value: false },
    error: { value: null },
    hasMore: { value: false },
    refresh: { value: () => undefined },
  }) as QueryResult<K>;
}

/**
 * On a record page (`"pages": { "path": "/shop/:slug", … }` in app/schema.json): that page's record. Pass the collection
 * name for its exact type, e.g. `const product = useRecord('products')`.
 */
export function useRecord<K extends CollectionName>(collection?: K): RecordOf<K> {
  const { record, path } = useKit();
  if (!record) {
    throw new Error(
      `useRecord() only works on a record page (from "pages" in app/schema.json), not on ${path}`,
    );
  }
  if (collection !== undefined && record.collection !== collection) {
    throw new Error(`This page shows a record of "${record.collection}", not "${collection}"`);
  }
  return record.record as RecordOf<K>;
}

/** A related record by id, e.g. a product's category: `useRelated('categories', product.category)`. */
export function useRelated<K extends CollectionName>(
  collection: K,
  id: string | null | undefined,
): RecordOf<K> | null {
  const records = useCollectionRecords(collection);
  return id
    ? ((records.find((record) => record.id === id) as RecordOf<K> | undefined) ?? null)
    : null;
}

export interface PriceProps {
  /** Whole cents, from a money field. */
  value: number | null | undefined;
  /** The old price, shown struck through when it's higher. */
  compareAt?: number | null;
  className?: string;
}

/** A money field in the site's currency: `<Price value={product.price} compareAt={product.compareAtPrice} />`. */
export function Price({
  value,
  compareAt,
  className,
  'data-orngpages-src': sourceStamp,
}: PriceProps & { 'data-orngpages-src'?: string }) {
  const { data, currency: siteCurrency, manifest } = useKit();
  if (value === null || value === undefined) {
    return null;
  }
  const currency = siteCurrency ?? data?.currency ?? 'USD';
  const format = (minor: number) => formatMoney(minor, currency, manifest.locale || 'en-US');
  const was = typeof compareAt === 'number' && compareAt > value ? compareAt : null;
  return (
    <span
      className={['price', className].filter(Boolean).join(' ')}
      data-orngpages-src={sourceStamp}
    >
      <span className="price-now">{format(value)}</span>
      {was !== null && <s className="price-was">{format(was)}</s>}
    </span>
  );
}
