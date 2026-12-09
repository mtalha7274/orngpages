import { describe, expect, it } from 'vitest';
import {
  accessReportText,
  AppSchemaSchema,
  runAccessTests,
  toPublicRecord,
  checkRule,
  compileRule,
  evaluateRule,
  loadRule,
  parseRule,
  checkRecordInput,
  type AppCollection,
  type RuleRecord,
} from './index';

/** The first-slice example from DYNAMIC-SITES-PLAN §4.1. */
const STORE_SCHEMA = {
  version: 1,
  collections: {
    categories: {
      label: 'Categories',
      kind: 'content',
      titleField: 'name',
      fields: {
        name: { type: 'text', required: true, max: 60 },
        slug: { type: 'slug', from: 'name' },
      },
      rules: { list: 'true', view: 'true', create: 'owner', update: 'owner', delete: 'owner' },
      order: 'manual',
    },
    products: {
      label: 'Products',
      kind: 'content',
      block: 'products',
      titleField: 'name',
      fields: {
        name: { type: 'text', required: true, max: 120 },
        slug: { type: 'slug', from: 'name' },
        description: { type: 'markdown', max: 5000 },
        price: { type: 'money', required: true },
        compareAtPrice: { type: 'money' },
        images: { type: 'images', max: 8 },
        category: { type: 'relation', to: 'categories' },
        options: { type: 'json', schema: 'product-options' },
        stock: { type: 'stock' },
        sku: { type: 'text', max: 60 },
        active: { type: 'boolean', default: true },
        featured: { type: 'boolean', default: false },
        cost: { type: 'money', hidden: true },
      },
      rules: {
        list: 'active == true',
        view: 'active == true',
        create: 'owner',
        update: 'owner',
        delete: 'owner',
      },
      pages: { path: '/shop/:slug', file: 'src/pages/Product.tsx' },
    },
    variants: {
      label: 'Variants',
      kind: 'content',
      block: 'variants',
      fields: {
        product: { type: 'relation', to: 'products', required: true },
        options: { type: 'json', schema: 'variant-options' },
        price: { type: 'money' },
        stock: { type: 'stock' },
        sku: { type: 'text', max: 60 },
        active: { type: 'boolean', default: true },
      },
      rules: {
        list: 'active == true',
        view: 'active == true',
        create: 'owner',
        update: 'owner',
        delete: 'owner',
      },
    },
  },
};

const products = AppSchemaSchema.parse(STORE_SCHEMA).collections.products!;
const visitor = { isOwner: false, now: new Date('2026-10-14T12:00:00Z') };

describe('platform file URLs', () => {
  const collection = AppSchemaSchema.parse({
    version: 1,
    collections: {
      attachments: { label: 'Attachments', kind: 'user-data', fields: { url: { type: 'url' } } },
    },
  }).collections.attachments!;
  const file = '/_api/v1/files/00000000-0000-7000-8000-000000000001';
  it.each([file, 'https://example.com/photo.png'])('accepts %s in record URL fields', (url) => {
    expect(checkRecordInput(collection, { url }, { partial: false }).problems).toEqual([]);
  });
  it.each([
    '//attacker.test/file',
    '/unrelated/path',
    `${file}?redirect=elsewhere`,
    'javascript:alert(1)',
  ])('rejects %s', (url) => {
    expect(checkRecordInput(collection, { url }, { partial: false }).problems).toHaveLength(1);
  });
  it('accepts uploads in images fields', () => {
    const photos = AppSchemaSchema.parse({
      version: 1,
      collections: {
        profiles: { label: 'Profiles', kind: 'user-data', fields: { photos: { type: 'images' } } },
      },
    }).collections.profiles!;
    expect(checkRecordInput(photos, { photos: [file] }, { partial: true }).problems).toEqual([]);
    expect(
      checkRecordInput(photos, { photos: ['/unrelated/path'] }, { partial: true }).problems,
    ).toHaveLength(1);
  });
  it('accepts the platform assets over http in development', () => {
    const photos = AppSchemaSchema.parse({
      version: 1,
      collections: {
        profiles: { label: 'Profiles', kind: 'user-data', fields: { photos: { type: 'images' } } },
      },
    }).collections.profiles!;
    const assetsBaseUrl = 'http://localhost:9000/orngpages-assets';
    const check = (url: string) =>
      checkRecordInput(photos, { photos: [url] }, { partial: true, assetsBaseUrl }).problems;
    expect(check(`${assetsBaseUrl}/projects/p1/uploads/a.webp`)).toEqual([]);
    expect(check('http://localhost:9000/other-bucket/a.webp')).toHaveLength(1);
  });
});

function record(data: Record<string, unknown>, stock: number | null = null): RuleRecord {
  return {
    id: 'r1',
    data,
    stock,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T00:00:00Z',
  };
}

function problems(
  source: string,
  collection: AppCollection = products,
  operation: 'list' | 'create' = 'list',
) {
  return checkRule(parseRule(source), { operation, collection });
}

describe('app schema', () => {
  it('accepts the plan example', () => {
    expect(AppSchemaSchema.safeParse(STORE_SCHEMA).success).toBe(true);
  });

  it('refuses a relation to a missing collection, a second stock field and a visitor write rule', () => {
    const bad = JSON.parse(JSON.stringify(STORE_SCHEMA));
    bad.collections.products.fields.category.to = 'nope';
    bad.collections.products.fields.stock2 = { type: 'stock' };
    bad.collections.products.rules.create = 'true';
    const result = AppSchemaSchema.safeParse(bad);
    expect(result.success).toBe(false);
    const messages = result.error!.issues.map((issue) => issue.message).join('\n');
    expect(messages).toContain('There is no collection "nope"');
    expect(messages).toContain('only one stock field');
    expect(messages).toContain('must be owner or false');
  });
});

describe('rules', () => {
  it('parses the grammar, including parts that need visitor accounts', () => {
    expect(parseRule("active == true && (price < 5000 || category in ['a', 'b'])").kind).toBe(
      'and',
    );
    expect(parseRule("auth.id == record.owner || role('staff')").kind).toBe('or');
    expect(() => parseRule('price = 5')).toThrow('Use ==');
    expect(() => parseRule("name == 'x")).toThrow('closing quote');
  });

  it('refuses hidden fields, unknown fields, type mismatches and account-only parts', () => {
    expect(problems('cost > 100')[0]).toContain('hidden or personal');
    expect(problems('colour == "red"')[0]).toContain('no field "colour"');
    expect(problems("price == 'cheap'")[0]).toContain("Can't compare number with text");
    expect(problems('name')[0]).toContain('true or false');
    expect(problems('signedIn')[0]).toContain('visitor accounts');
    expect(problems('description == "x"')[0]).toContain("can't be compared");
    expect(problems('true', products, 'create')[0]).toContain('must be owner or false');
    expect(problems('owner', products, 'create')).toEqual([]);
  });

  it('evaluates with null-safe, two-valued logic', () => {
    const rule = (source: string) => loadRule(source, 'list', products);
    expect(evaluateRule(rule('active == true'), products, record({ active: true }), visitor)).toBe(
      true,
    );
    expect(evaluateRule(rule('active'), products, record({}), visitor)).toBe(false);
    expect(evaluateRule(rule('!active'), products, record({}), visitor)).toBe(true);
    expect(evaluateRule(rule('compareAtPrice > 100'), products, record({}), visitor)).toBe(false);
    expect(evaluateRule(rule('!(compareAtPrice > 100)'), products, record({}), visitor)).toBe(true);
    expect(evaluateRule(rule('category == null'), products, record({}), visitor)).toBe(true);
    expect(evaluateRule(rule('stock > 0'), products, record({}, 3), visitor)).toBe(true);
    expect(evaluateRule(rule('createdAt < now'), products, record({}), visitor)).toBe(true);
    expect(
      evaluateRule(rule("sku in ['A1', 'B2']"), products, record({ sku: 'B2' }), visitor),
    ).toBe(true);
    expect(evaluateRule(rule('owner'), products, record({}), visitor)).toBe(false);
  });

  it('compiles to SQL with every name and value as a parameter', () => {
    const compiled = compileRule("active == true && sku in ['A1']", 'list', products, visitor, {
      alias: 'r',
      paramOffset: 3,
    });
    expect(compiled.sql).toBe(
      `(((("r"."data" ->> $4::text)::boolean) IS NOT DISTINCT FROM TRUE) AND COALESCE((("r"."data" ->> $5::text)) = ANY($6::text[]), FALSE))`,
    );
    expect(compiled.params).toEqual(['active', 'sku', ['A1']]);
  });
});

describe('access tests', () => {
  it('passes the store schema and reports in plain words', () => {
    const result = runAccessTests(AppSchemaSchema.parse(STORE_SCHEMA));
    expect(result.failures).toEqual([]);
    expect(accessReportText(result.report)).toBe(
      'Anyone can see: Categories, Products (when active == true) and Variants (when active == true). Only you can see: cost of products.',
    );
  });

  it('fails a public collection with personal-looking fields, and strips private fields', () => {
    const schema = JSON.parse(JSON.stringify(STORE_SCHEMA));
    schema.collections.products.fields.customerName = { type: 'text' };
    schema.collections.products.fields.contact = { type: 'email' };
    const parsed = AppSchemaSchema.parse(schema);
    const result = runAccessTests(parsed);
    expect(result.failures.map((failure) => failure.field)).toEqual(['customerName']);
    const published = toPublicRecord(parsed.collections.products!, {
      id: 'x',
      data: { name: 'Ring', cost: 300, contact: 'a@b.c' },
      stock: 2,
    });
    expect(published).toEqual({ id: 'x', name: 'Ring', stock: 2 });
  });
});
