import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  type AppCollection,
  type AppSchema,
  type CartLine,
  DEFAULT_STORE_SETTINGS,
  evaluateRule,
  loadRule,
  MAX_LINE_QUANTITY,
  optionsLabel,
  type PricedItem,
  ruleSource,
  type StoreSettings,
  StoreSettingsSchema,
} from '@repo/shared/app';
import { In, IsNull } from 'typeorm';
import type { AppScope } from '../app-db.service';
import type { AppRecordEntity } from '../../database/entities';

/**
 * DYNAMIC-SITES-PLAN §19.1, DY3.4–3.6: what the store's public API, the owner's Orders and the worker share. Prices,
 * names and stock always come from records here, never from the browser.
 */

/** The store's collections in a published schema, by the recipe block they came from (the AI may rename them). */
export interface StoreCollections {
  products: { name: string; collection: AppCollection };
  variants: { name: string; collection: AppCollection } | null;
}

export function storeCollections(schema: AppSchema | null | undefined): StoreCollections | null {
  const entries = Object.entries(schema?.collections ?? {});
  const products = entries.find(([, collection]) => collection.block === 'products');
  if (!products) {
    return null;
  }
  const variants = entries.find(([, collection]) => collection.block === 'variants');
  return {
    products: { name: products[0], collection: products[1] },
    variants: variants ? { name: variants[0], collection: variants[1] } : null,
  };
}

export function parseStoreSettings(raw: unknown): StoreSettings {
  const parsed = StoreSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_STORE_SETTINGS;
}

/** The details form key the AI asks bank details under (STORE_BUILD_STEPS tells it). */
export const BANK_DETAILS_KEY = 'bankDetails';

/**
 * PROTOTYPE-QUALITY-PLAN PQ1.9: what a details form gives the store, saved by code like the business details, so the
 * AI's turn after it never has to (the Lahore Bakery's answers were saved, then reported "Not done yet"). Bank details
 * turn bank transfer on with them; the business address is where buyers collect when pickup has no address yet.
 */
export function storePatchFromDetails(
  fields: readonly { key: string }[],
  values: Readonly<Record<string, unknown>>,
  current: StoreSettings,
): { settings: StoreSettings; saved: string[] } | null {
  const saved: string[] = [];
  let next = current;
  const bank = values[BANK_DETAILS_KEY];
  if (
    fields.some((field) => field.key === BANK_DETAILS_KEY) &&
    typeof bank === 'string' &&
    bank.trim()
  ) {
    next = {
      ...next,
      payments: {
        ...next.payments,
        bankTransfer: { enabled: true, details: bank.trim().slice(0, 1000) },
      },
    };
    saved.push('bank transfer details');
  }
  const pickupKey = ['pickupAddress', 'address'].find((key) =>
    fields.some((field) => field.key === key && key in values),
  );
  const address = pickupKey ? addressText(values[pickupKey]) : '';
  if (
    address &&
    next.pickup.enabled &&
    (pickupKey === 'pickupAddress' || !next.pickup.address.trim())
  ) {
    next = { ...next, pickup: { ...next.pickup, address: address.slice(0, 300) } };
    saved.push('pickup address');
  }
  return saved.length > 0 ? { settings: next, saved } : null;
}

function addressText(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (value && typeof value === 'object') {
    const parts = value as Record<string, unknown>;
    return ['line1', 'line2', 'city', 'region', 'postalCode']
      .map((key) => parts[key])
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join(', ');
  }
  return '';
}

/** One line per item: a tampered cart can't split one item into several lines to get around stock or limits. */
export function mergeLines(
  lines: CartLine[],
): { productId: string; variantId: string | null; quantity: number }[] {
  const merged = new Map<
    string,
    { productId: string; variantId: string | null; quantity: number }
  >();
  for (const line of lines) {
    const variantId = line.variantId ?? null;
    const key = `${line.productId}:${variantId ?? ''}`;
    const existing = merged.get(key);
    merged.set(key, {
      productId: line.productId,
      variantId,
      quantity: Math.min(MAX_LINE_QUANTITY, (existing?.quantity ?? 0) + line.quantity),
    });
  }
  return [...merged.values()];
}

const asMoney = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

/** A requested item as the server prices it, with the record that holds its stock. */
export interface ResolvedItem {
  item: PricedItem;
  quantity: number;
  /** The record whose `stock` column counts this item (the variant, or the product without variants). */
  stockRecordId: string | null;
}

/**
 * The items a cart asks for, from the live records a visitor may see (each collection's `view` rule). Anything else
 * (deleted, inactive, another site's id, a variant of another product, a product with options asked for without a
 * variant) is `available: false`.
 */
export async function resolveItems(
  scope: AppScope,
  store: StoreCollections,
  lines: { productId: string; variantId: string | null; quantity: number }[],
  now = new Date(),
): Promise<ResolvedItem[]> {
  const visitor = { isOwner: false, now };
  const names = [store.products.name, ...(store.variants ? [store.variants.name] : [])];
  const ids = [
    ...new Set(
      lines.flatMap((line) => [line.productId, ...(line.variantId ? [line.variantId] : [])]),
    ),
  ];
  const rows = ids.length
    ? await scope.records.find({
        where: { ...scope.where, id: In(ids), collection: In(names), deletedAt: IsNull() },
      })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const productView = loadRule(
    ruleSource(store.products.collection, 'view'),
    'view',
    store.products.collection,
  );
  const variantView = store.variants
    ? loadRule(ruleSource(store.variants.collection, 'view'), 'view', store.variants.collection)
    : null;
  const visible = (
    row: AppRecordEntity | undefined,
    collection: string,
  ): row is AppRecordEntity => {
    if (!row || row.collection !== collection) {
      return false;
    }
    if (collection === store.products.name) {
      return evaluateRule(productView, store.products.collection, row, visitor);
    }
    return Boolean(
      store.variants &&
      variantView &&
      evaluateRule(variantView, store.variants.collection, row, visitor),
    );
  };

  return lines.map((line) => {
    const product = byId.get(line.productId);
    const unavailable = (name = 'Unavailable item'): ResolvedItem => ({
      item: {
        productId: line.productId,
        variantId: line.variantId,
        name,
        optionsLabel: '',
        unitPrice: 0,
        stock: null,
        available: false,
      },
      quantity: line.quantity,
      stockRecordId: null,
    });
    if (!visible(product, store.products.name)) {
      return unavailable();
    }
    const name = typeof product.data.name === 'string' ? product.data.name : 'Product';
    const options = Array.isArray(product.data.options)
      ? (product.data.options as { name: string }[])
      : [];
    if (!line.variantId) {
      const price = asMoney(product.data.price);
      if (options.length > 0 || price === null) {
        return unavailable(name);
      }
      return {
        item: {
          productId: product.id,
          variantId: null,
          name,
          optionsLabel: '',
          unitPrice: price,
          stock: product.stock,
          available: true,
        },
        quantity: line.quantity,
        stockRecordId: product.stock === null ? null : product.id,
      };
    }
    const variant = byId.get(line.variantId);
    if (
      !store.variants ||
      !visible(variant, store.variants.name) ||
      variant.data.product !== product.id
    ) {
      return unavailable(name);
    }
    const price = asMoney(variant.data.price) ?? asMoney(product.data.price);
    if (price === null) {
      return unavailable(name);
    }
    const chosen = (variant.data.options ?? {}) as Record<string, string>;
    // In the product's option order ("M, Blue"), whatever order the variant stored them in.
    const ordered = options.length
      ? Object.fromEntries(options.map((option) => [option.name, chosen[option.name] ?? '']))
      : chosen;
    return {
      item: {
        productId: product.id,
        variantId: variant.id,
        name,
        optionsLabel: optionsLabel(ordered),
        unitPrice: price,
        stock: variant.stock,
        available: true,
      },
      quantity: line.quantity,
      stockRecordId: variant.stock === null ? null : variant.id,
    };
  });
}

export class StockShortError extends Error {
  constructor(readonly recordId: string) {
    super(`Not enough stock for ${recordId}`);
    this.name = 'StockShortError';
  }
}

/**
 * Takes stock for an order inside the caller's transaction: one conditional update per record, so two buyers of the
 * last item can't both win. Untracked records (`stock` null) pass unchanged; a record that's gone or short throws
 * `StockShortError`, and the caller's transaction rolls every earlier update back. True when tracked stock was taken.
 */
export async function takeStock(
  scope: AppScope,
  items: { stockRecordId: string | null; quantity: number }[],
): Promise<boolean> {
  const totals = new Map<string, number>();
  for (const { stockRecordId, quantity } of items) {
    if (stockRecordId) {
      totals.set(stockRecordId, (totals.get(stockRecordId) ?? 0) + quantity);
    }
  }
  let tracked = false;
  // In id order, so two orders for the same records always lock them in the same order (no deadlocks).
  for (const [id, quantity] of [...totals].toSorted(([a], [b]) => a.localeCompare(b))) {
    // eslint-disable-next-line no-await-in-loop -- in order, inside one transaction
    const [rows] = (await scope.manager.query(
      `UPDATE app_records
          SET stock = stock - $1,
              "updatedAt" = CASE WHEN stock IS NULL THEN "updatedAt" ELSE now() END
        WHERE id = $2 AND "projectId" = $3 AND env = $4 AND "deletedAt" IS NULL
          AND (stock IS NULL OR stock >= $1)
        RETURNING stock IS NOT NULL AS tracked`,
      [quantity, id, scope.projectId, scope.env],
    )) as [{ tracked: boolean }[], number];
    if (rows.length === 0) {
      throw new StockShortError(id);
    }
    tracked ||= rows[0]!.tracked;
  }
  return tracked;
}

/** DY3.1: the next order number per site and env (#1001…), taken with one atomic update. */
export async function nextOrderNumber(scope: AppScope): Promise<number> {
  const [row] = (await scope.manager.query(
    `INSERT INTO app_order_counters ("projectId", env, next) VALUES ($1, $2, 1002)
       ON CONFLICT ("projectId", env) DO UPDATE SET next = app_order_counters.next + 1
       RETURNING next - 1 AS number`,
    [scope.projectId, scope.env],
  )) as { number: number }[];
  return row!.number;
}

/** Cancelling an order that took stock gives it back (records still tracked and not deleted). */
export async function returnStock(
  scope: AppScope,
  lines: { productId: string; variantId: string | null; quantity: number }[],
): Promise<void> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    const id = line.variantId ?? line.productId;
    totals.set(id, (totals.get(id) ?? 0) + line.quantity);
  }
  for (const [id, quantity] of [...totals].toSorted(([a], [b]) => a.localeCompare(b))) {
    // eslint-disable-next-line no-await-in-loop -- in order, inside one transaction
    await scope.manager.query(
      `UPDATE app_records SET stock = stock + $1, "updatedAt" = now()
        WHERE id = $2 AND "projectId" = $3 AND env = $4 AND stock IS NOT NULL`,
      [quantity, id, scope.projectId, scope.env],
    );
  }
}

/**
 * The order's access token (in the buyer's links): 128 bits derived from the order id with `STORE_LINK_SECRET`, so the
 * worker can link to the order page in later emails without the token ever being stored. Only its hash is stored, and
 * that's what a link is checked against.
 */
export function orderToken(orderId: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`order:${orderId}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}

export function hashOrderToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function orderTokenMatches(token: string, hash: string): boolean {
  const given = Buffer.from(hashOrderToken(token), 'hex');
  const stored = Buffer.from(hash, 'hex');
  return given.length === stored.length && timingSafeEqual(given, stored);
}

/** The buyer's order page on the site (`<OrderStatus>` reads `o` and `t`). */
export function orderPath(orderId: string, token: string): string {
  return `/order?o=${encodeURIComponent(orderId)}&t=${encodeURIComponent(token)}`;
}

// --- Worker jobs (queue `store`) -----------------------------------------------------------------------------------

export const STORE_JOBS = {
  /** A new order: the buyer's email (received, or confirm on custom domains) and, once confirmed, the owner's alert. */
  orderPlaced: 'order-placed',
  /** A custom-domain order the buyer just confirmed: "received" to the buyer, the alert to the owner. */
  orderConfirmed: 'order-confirmed',
  /** DY3.6: the buyer asked for the confirmation email again. */
  confirmResend: 'confirm-resend',
  /** The owner moved an order on (ready, cancelled): tell the buyer. */
  orderStatus: 'order-status',
  /** Stock changed outside the owner routes (orders): re-render the live pages that show it. */
  stockChanged: 'stock-changed',
  /** Hourly: unconfirmed orders past `CONFIRM_HOURS` are closed. */
  expireUnconfirmed: 'expire-unconfirmed',
  /** STORE-RETURN-PLAN SR0.3: an account reached its monthly orders ceiling: tell our team (once a month a project). */
  ordersCeiling: 'orders-ceiling',
} as const;

export interface OrderJob {
  projectId: string;
  orderId: string;
  /** The site's host the order was placed on, for the links in emails. */
  host: string;
}

export interface OrderStatusJob {
  projectId: string;
  orderId: string;
  status: 'READY' | 'CANCELLED';
}

export interface StockChangedJob {
  projectId: string;
}
