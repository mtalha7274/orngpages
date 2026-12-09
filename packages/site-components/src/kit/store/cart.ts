import { useSyncExternalStore } from 'react';

/**
 * DYNAMIC-SITES-PLAN §13.1, DY3.3: the visitor's cart, in their browser's `localStorage`. Platform code: site code may
 * not touch `localStorage` (the build gate bans it), so only the store islands read and write it. Names and prices are
 * kept for showing the cart without a round trip; the server always prices from records (`/store/quote`).
 */

export interface CartItem {
  productId: string;
  variantId: string | null;
  quantity: number;
  name: string;
  optionsLabel: string;
  unitPrice: number;
  image: string | null;
  /** The product's page, for the cart's links. */
  path: string | null;
}

/** Same limits as the server (`MAX_CART_LINES`, `MAX_LINE_QUANTITY` in `@repo/shared/app`). */
export const CART_MAX_LINES = 50;
export const CART_MAX_QUANTITY = 99;

const KEY = 'orngpages-cart-v1';
const EVENT = 'orngpages:cart';
const EMPTY: CartItem[] = [];

/** A changed copy (kept out of the `map` callbacks below). */
function patched<T extends object>(value: T, patch: Partial<T>): T {
  return { ...value, ...patch };
}

let cachedRaw: string | null = null;
let cachedItems: CartItem[] = EMPTY;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Blocked storage (private modes, strict settings): the cart lives for the page only.
    return null;
  }
}

function isItem(value: unknown): value is CartItem {
  const item = value as Partial<CartItem> | null;
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof item.productId === 'string' &&
    (item.variantId === null || typeof item.variantId === 'string') &&
    typeof item.quantity === 'number' &&
    Number.isInteger(item.quantity) &&
    item.quantity > 0 &&
    typeof item.name === 'string' &&
    typeof item.unitPrice === 'number'
  );
}

let memory: string | null = null;

function readRaw(): string | null {
  const store = storage();
  if (!store) {
    return memory;
  }
  try {
    return store.getItem(KEY);
  } catch {
    return memory;
  }
}

export function readCart(): CartItem[] {
  const raw = readRaw();
  if (raw === cachedRaw) {
    return cachedItems;
  }
  cachedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cachedItems = Array.isArray(parsed)
      ? parsed
          .filter(isItem)
          .slice(0, CART_MAX_LINES)
          .map((item) =>
            patched(item, {
              quantity: Math.min(item.quantity, CART_MAX_QUANTITY),
              optionsLabel: item.optionsLabel ?? '',
              image: item.image ?? null,
              path: item.path ?? null,
            }),
          )
      : EMPTY;
  } catch {
    cachedItems = EMPTY;
  }
  return cachedItems;
}

function writeCart(items: CartItem[]): void {
  const raw = JSON.stringify(items.slice(0, CART_MAX_LINES));
  memory = raw;
  try {
    storage()?.setItem(KEY, raw);
  } catch {
    // Full or blocked: the in-memory copy still serves this page.
  }
  window.dispatchEvent(new Event(EVENT));
}

const sameLine = (item: CartItem, productId: string, variantId: string | null) =>
  item.productId === productId && item.variantId === variantId;

export function addToCart(item: CartItem): void {
  const items = readCart();
  const existing = items.find((line) => sameLine(line, item.productId, item.variantId));
  writeCart(
    existing
      ? items.map((line) =>
          line === existing
            ? {
                ...item,
                quantity: Math.min(line.quantity + item.quantity, CART_MAX_QUANTITY),
              }
            : line,
        )
      : [...items, { ...item, quantity: Math.min(item.quantity, CART_MAX_QUANTITY) }],
  );
}

export function setCartQuantity(
  productId: string,
  variantId: string | null,
  quantity: number,
): void {
  writeCart(
    quantity <= 0
      ? readCart().filter((line) => !sameLine(line, productId, variantId))
      : readCart().map((line) =>
          sameLine(line, productId, variantId)
            ? patched(line, { quantity: Math.min(Math.floor(quantity), CART_MAX_QUANTITY) })
            : line,
        ),
  );
}

/** After a quote: keep the server's names and prices so the cart shows what the buyer will pay. */
export function refreshCartPrices(
  lines: {
    productId: string;
    variantId: string | null;
    name: string;
    optionsLabel: string;
    unitPrice: number;
  }[],
): void {
  const items = readCart();
  let changed = false;
  const next = items.map((item) => {
    const line = lines.find((candidate) =>
      sameLine(item, candidate.productId, candidate.variantId),
    );
    if (
      !line ||
      (line.name === item.name &&
        line.optionsLabel === item.optionsLabel &&
        line.unitPrice === item.unitPrice)
    ) {
      return item;
    }
    changed = true;
    return patched(item, {
      name: line.name,
      optionsLabel: line.optionsLabel,
      unitPrice: line.unitPrice,
    });
  });
  if (changed) {
    writeCart(next);
  }
}

export function clearCart(): void {
  writeCart([]);
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) {
      onChange();
    }
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The cart, kept in sync across islands and tabs. Empty while prerendering. */
export function useCart(): CartItem[] {
  return useSyncExternalStore(subscribe, readCart, () => EMPTY);
}

export function cartCount(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}
