import { posix } from 'node:path';
import { Injectable } from '@nestjs/common';
import { LAYOUT_PATH } from '@repo/shared';
import {
  APP_SCHEMA_PATH,
  APP_SETTINGS_PATH,
  type AppSchema,
  countryName,
  currencyForCountry,
  IMAGE_HOSTS,
  STORE_MIN_CATEGORIES,
  STORE_MIN_PRODUCTS,
  STORE_SAMPLE_CATEGORIES,
  STORE_SAMPLES_PER_CATEGORY,
} from '@repo/shared/app';
import { readManifest } from '../../code/tools/site-edits';
import { AppDbService } from '../app-db.service';

/**
 * PROTOTYPE-QUALITY-PLAN PQ1.1: what a store needs for a buyer to buy, checked by code on every run of a project with
 * the store on. The Lahore Bakery (2026-10-22) ended with no products, the cart button dropped from the header and a
 * form on the shop page, and `check_site` said "no problems". Each problem is a sentence the AI can act on. The owner's
 * own facts (bank details, a pickup address) are readiness (`StoreOwnerService`), never here: they wait on the owner.
 */

/** `add_feature`'s summary for a new store: a run that says it is filling its shop now. */
export const STORE_ADDED_SUMMARY = 'Added a shop';

/** The pages a store can't work without (the product page is the products collection's own). */
export const STORE_PAGES = ['/shop', '/cart', '/checkout', '/order'] as const;

const RESOLVE = ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts'];
const IMPORT_RE = /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;

/** A file and every site file it imports, as one text: what that page or layout puts on the screen comes from these. */
export function renderedSource(files: ReadonlyMap<string, string>, entry: string): string {
  return renderedFiles(files, entry)
    .map((path) => files.get(path))
    .join('\n');
}

/** A file and every site file it imports (relative or `@/`), by path. */
export function renderedFiles(files: ReadonlyMap<string, string>, entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const path = queue.pop()!;
    const content = files.get(path);
    if (content === undefined || seen.has(path)) {
      continue;
    }
    seen.add(path);
    for (const [, spec] of content.matchAll(IMPORT_RE)) {
      const base = spec!.startsWith('.')
        ? posix.normalize(posix.join(posix.dirname(path), spec!))
        : spec!.startsWith('@/')
          ? `src/${spec!.slice(2)}`
          : null;
      const target = base ? RESOLVE.map((ext) => base + ext).find((file) => files.has(file)) : null;
      if (target && /\.[jt]sx?$/.test(target)) {
        queue.push(target);
      }
    }
  }
  return [...seen];
}

export interface StoreShape {
  products: string;
  categories: string | null;
  /** The products collection's page (`/shop/:slug`) and its file; null when it has none. */
  productPage: string | null;
  productFile: string | null;
}

/** The store's collections, or null for a project without a store. */
export function storeShape(files: ReadonlyMap<string, string>): StoreShape | null {
  let schema: AppSchema | null = null;
  try {
    schema = JSON.parse(files.get(APP_SCHEMA_PATH) ?? 'null') as AppSchema | null;
  } catch {
    return null;
  }
  const entries = Object.entries(schema?.collections ?? {});
  const products = entries.find(([, collection]) => collection.block === 'products');
  if (!products) {
    return null;
  }
  const categories = entries.find(([, collection]) => collection.block === 'categories');
  const page = (products[1] as { pages?: { path?: string; file?: string } }).pages;
  return {
    products: products[0],
    categories: categories?.[0] ?? null,
    productPage: page?.path ?? null,
    productFile: page?.file ?? null,
  };
}

/** Page path to file; null when site.json can't be read (the build check reports that, not the store). */
function pageFiles(files: ReadonlyMap<string, string>): Map<string, string> | null {
  try {
    return new Map(readManifest(files).pages.map((page) => [page.path, page.file]));
  } catch {
    return null;
  }
}

/** The header renders `<CartButton />`: from the Layout, or (an older site whose header is a section) the home page. */
export function hasCartButton(files: ReadonlyMap<string, string>): boolean {
  const home = pageFiles(files)?.get('/');
  return [LAYOUT_PATH, ...(home ? [home] : [])].some((entry) =>
    renderedSource(files, entry).includes('<CartButton'),
  );
}

const linksToShop = (source: string) => /\b(?:to|href)=\{?["'`]\/shop["'`]/.test(source);

/** What the store's files are missing, checked without the database. */
export function storeFileProblems(files: ReadonlyMap<string, string>, store: StoreShape): string[] {
  const problems: string[] = [];
  const pages = pageFiles(files) ?? new Map<string, string>();
  const readable = pageFiles(files) !== null;
  const readsProducts = new RegExp(`useQuery\\(\\s*['"]${store.products}['"]`);
  if (!hasCartButton(files)) {
    problems.push(
      `The header has no cart button: put <CartButton /> (from @orngpages/site-kit) back in ${LAYOUT_PATH}'s data-header-actions group, so buyers can open their cart on every page.`,
    );
  }
  const missing = readable ? STORE_PAGES.filter((path) => !pages.has(path)) : [];
  if (missing.length > 0) {
    problems.push(
      `The store is missing its ${missing.join(', ')} ${missing.length === 1 ? 'page' : 'pages'}: call add_feature with "store" to put ${missing.length === 1 ? 'it' : 'them'} back.`,
    );
  }
  if (!store.productPage) {
    problems.push(
      `The products have no page of their own: give the ${store.products} collection "pages": { "path": "/shop/:slug", "file": "src/pages/Product.tsx" } in ${APP_SCHEMA_PATH}.`,
    );
  }
  const shopFile = pages.get('/shop');
  if (shopFile) {
    const shop = renderedSource(files, shopFile);
    if (!readsProducts.test(shop)) {
      problems.push(
        `The shop page doesn't list the products: show every active product from useQuery('${store.products}') as a grid of ProductCard.`,
      );
    }
    if (/\.filter\([\s\S]{0,120}?\bimages\b/.test(files.get(shopFile) ?? '')) {
      problems.push(
        'The shop page hides products without photos: show every active product, and give any product that has no photo its own (search_stock_photos, then update_records).',
      );
    }
    // BUILDER-ENHANCEMENTS EN1: buyers add from the grid too, not only from each product's page.
    if (readsProducts.test(shop) && !shop.includes('<AddToCart')) {
      problems.push(
        'The product cards have no Add to cart: put <AddToCart product={product} /> (from @orngpages/site-kit) in ProductCard, under its link to the product page (never inside the link).',
      );
    }
    if (shop.includes('<LeadForm')) {
      problems.push(
        'The shop page has a form on it: move the order request form to its own page at /custom-orders (add_page, in the menu) and link it from the shop with a small card.',
      );
    }
  }
  const homeFile = pages.get('/');
  // EN15.D2: a new store's home page is the shop itself, which the checks above already cover.
  const homeIsShop = Boolean(
    homeFile && shopFile && renderedFiles(files, homeFile).includes(shopFile),
  );
  if (homeFile && !homeIsShop) {
    const home = renderedSource(files, homeFile);
    if (!readsProducts.test(home)) {
      problems.push(
        `The home page shows no products: add a featured products row (useQuery('${store.products}', { limit: 8 }), each a ProductCard linking to its page) and the categories.`,
      );
    }
    if (!linksToShop(home)) {
      problems.push('Nothing on the home page goes to the shop: make its main button go to /shop.');
    }
  }
  return problems;
}

export interface StoreCatalog {
  /** Active products. */
  active: number;
  /** Active products with a price and at least one photo. */
  ready: number;
  /** Categories with at least one active product. */
  categoriesInUse: number;
  /** Categories with no active product, by name. */
  emptyCategories: string[];
  /** Every category and its active products, in the shop's order (PQ1.6: told to the AI after it adds products). */
  byCategory?: { name: string; products: number }[];
}

/** A shop the AI is filling (a first build, or the store added this run) looks like a real store: PQ0.3's samples. */
export function catalogProblems(catalog: StoreCatalog, store: StoreShape): string[] {
  const problems: string[] = [];
  const target = STORE_SAMPLE_CATEGORIES * STORE_SAMPLES_PER_CATEGORY;
  if (catalog.active > catalog.ready) {
    const without = catalog.active - catalog.ready;
    problems.push(
      `${without} ${without === 1 ? 'product has' : 'products have'} no photo or no price: give each its own photo and a typical price with update_records.`,
    );
  }
  if (catalog.ready < STORE_MIN_PRODUCTS) {
    problems.push(
      `The shop has ${catalog.ready} ${catalog.ready === 1 ? 'product' : 'products'} with a photo and a price, so it looks empty: fill it to ${STORE_MIN_PRODUCTS} to ${target} sample products (sample: true) in ${STORE_MIN_CATEGORIES} or ${STORE_SAMPLE_CATEGORIES} categories, each with its own photo, a typical price and a two-sentence description (add_records on "${store.products}", one call per category).`,
    );
  } else if (store.categories && catalog.categoriesInUse < STORE_MIN_CATEGORIES) {
    problems.push(
      `The products are in ${catalog.categoriesInUse} ${catalog.categoriesInUse === 1 ? 'category' : 'categories'}: spread them over ${STORE_MIN_CATEGORIES} or ${STORE_SAMPLE_CATEGORIES} (add_records on "${store.categories}", then update_records to set each product's category).`,
    );
  }
  if (catalog.emptyCategories.length > 0) {
    problems.push(
      `These categories have no products, so their links lead nowhere: ${catalog.emptyCategories.join(', ')}. Add ${STORE_SAMPLES_PER_CATEGORY} products to each, or delete them with delete_records.`,
    );
  }
  return problems;
}

/** The store prices in the money of the business's country (PQ1.5); null when it does or the country isn't known. */
export function currencyProblem(
  files: ReadonlyMap<string, string>,
  country: string | null | undefined,
): string | null {
  const expected = currencyForCountry(country);
  if (!expected || !country) {
    return null;
  }
  let current = 'USD';
  try {
    current =
      (JSON.parse(files.get(APP_SETTINGS_PATH) ?? '{}') as { currency?: string }).currency ?? 'USD';
  } catch {
    // An unreadable settings file reads as the default; the build check reports it.
  }
  return current === expected
    ? null
    : `The store prices in ${current}, but the business is in ${countryName(country)}: set currency ${expected} with update_store_settings, then re-price the products in ${expected} (money is minor units).`;
}

/** PQ1.2: an AI save can't take away what buyers need while the store is on: the cart button, or a store page. */
export function storeGuardRefusal(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): { message: string; hint: string } | null {
  if (!storeShape(before) || !storeShape(after)) {
    return null;
  }
  if (hasCartButton(before) && !hasCartButton(after)) {
    return {
      message: "That change would take the cart button out of the header, so it wasn't saved.",
      hint: "Keep <CartButton /> (from @orngpages/site-kit) in the header's data-header-actions group: buyers open their cart from it on every page.",
    };
  }
  const was = pageFiles(before);
  const now = pageFiles(after);
  // An unreadable site.json is the build check's to refuse, with its own message.
  const lost = was && now ? STORE_PAGES.filter((path) => was.has(path) && !now.has(path)) : [];
  if (lost.length > 0) {
    return {
      message: `That change would remove the store's ${lost.join(', ')} ${lost.length === 1 ? 'page' : 'pages'}, so it wasn't saved.`,
      hint: 'Keep the shop, cart, checkout and order pages: to change how one looks, edit its file.',
    };
  }
  return null;
}

@Injectable()
export class StoreContractService {
  constructor(private readonly db: AppDbService) {}

  /**
   * Everything the store is missing. `fillCatalog`: the AI is filling this shop now (a first build, or the store was
   * added this run), so the sample count and the currency count too; afterwards the products are the owner's.
   */
  async problems(
    project: { id: string; intakeAnswers: { country?: string }; dataHomeId?: string | null },
    files: ReadonlyMap<string, string>,
    { fillCatalog }: { fillCatalog: boolean },
  ): Promise<string[]> {
    // SHARED-DATA-PLAN: a project using another's data sees its home's products, but the shop stays in the home.
    if (project.dataHomeId) {
      return [];
    }
    const store = storeShape(files);
    if (!store) {
      return [];
    }
    const problems = storeFileProblems(files, store);
    if (fillCatalog) {
      problems.push(...catalogProblems(await this.catalog(project.id, store), store));
      const currency = currencyProblem(files, project.intakeAnswers.country);
      if (currency) {
        problems.push(currency);
      }
    }
    return problems;
  }

  /** BUILDER-ENHANCEMENTS EN19: active products whose first photo is still a stock photo (the AI's Pexels pick). */
  async stockPhotoCount(projectId: string, files: ReadonlyMap<string, string>): Promise<number> {
    const store = storeShape(files);
    if (!store) {
      return 0;
    }
    return this.db.withAppScope(projectId, 'live', async (scope) => {
      const [row] = await scope.manager.query<{ stock: number }[]>(
        `SELECT count(*)::int AS stock
           FROM app_records
          WHERE "projectId" = $1 AND env = $2 AND collection = $3 AND "deletedAt" IS NULL
            AND coalesce(data->>'active', 'true') = 'true'
            AND jsonb_typeof(data->'images') = 'array'
            AND split_part(data->'images'->>0, '/', 3) = ANY($4)`,
        [scope.projectId, scope.env, store.products, IMAGE_HOSTS],
      );
      return row?.stock ?? 0;
    });
  }

  /** The shop's products and categories as buyers see them (the live data the preview shows). */
  catalog(projectId: string, store: StoreShape): Promise<StoreCatalog> {
    return this.db.withAppScope(projectId, 'live', async (scope) => {
      const [row] = await scope.manager.query<{ active: number; ready: number }[]>(
        `SELECT count(*)::int AS active,
                count(*) FILTER (WHERE jsonb_typeof(data->'price') = 'number'
                  AND jsonb_typeof(data->'images') = 'array' AND jsonb_array_length(data->'images') > 0)::int AS ready
           FROM app_records
          WHERE "projectId" = $1 AND env = $2 AND collection = $3 AND "deletedAt" IS NULL
            AND coalesce(data->>'active', 'true') = 'true'`,
        [scope.projectId, scope.env, store.products],
      );
      const categories = store.categories
        ? await scope.manager.query<{ name: string; products: number }[]>(
            `SELECT coalesce(c.data->>'name', c.slug, 'Unnamed') AS name,
                    (SELECT count(*) FROM app_records p
                      WHERE p."projectId" = c."projectId" AND p.env = c.env AND p.collection = $3
                        AND p."deletedAt" IS NULL AND coalesce(p.data->>'active', 'true') = 'true'
                        AND p.data->>'category' = c.id::text)::int AS products
               FROM app_records c
              WHERE c."projectId" = $1 AND c.env = $2 AND c.collection = $4 AND c."deletedAt" IS NULL
              ORDER BY c.position`,
            [scope.projectId, scope.env, store.products, store.categories],
          )
        : [];
      return {
        active: row?.active ?? 0,
        ready: row?.ready ?? 0,
        categoriesInUse: categories.filter((category) => category.products > 0).length,
        emptyCategories: categories
          .filter((category) => category.products === 0)
          .map((category) => category.name),
        byCategory: categories,
      };
    });
  }
}
