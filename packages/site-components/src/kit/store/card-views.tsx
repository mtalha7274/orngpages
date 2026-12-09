import { useEffect, useMemo, useRef, useState } from 'react';
import { addToCart } from './cart';
import { moneyFormatter } from './client';
import { classes, openCartPanel, type ProductOptionsViewProps } from './views';

/**
 * BUILDER-ENHANCEMENTS EN1, EN2: the shop page's islands. `AddToCart` puts one tap to the cart on every product card (a
 * product with options opens a small picker in the card first); `ShopSearch` filters the prerendered product grid as
 * the buyer types or picks a category. Platform code, styled through the theme (`store.css`).
 */

// --- <AddToCart> --------------------------------------------------------------------------------------------------

export type AddToCartViewProps = Omit<ProductOptionsViewProps, 'addLabel'> & {
  /** The button's text. */
  label: string;
};

const ADDED_MS = 1800;

function PlusIcon() {
  return (
    <svg
      className="store-card-add-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      className="store-card-add-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** The first combination still in stock, so the picker opens on something the buyer can add. */
function firstChoice(
  options: AddToCartViewProps['options'],
  variants: AddToCartViewProps['variants'],
): Record<string, string> {
  const inStock = variants.find((variant) => variant.stock !== 0);
  return Object.fromEntries(
    options.map((option) => [option.name, inStock?.options[option.name] ?? option.values[0] ?? '']),
  );
}

export function AddToCartView({
  currency,
  locale,
  product,
  options,
  variants,
  label,
  className,
}: AddToCartViewProps) {
  const money = moneyFormatter(currency, locale);
  const hasOptions = options.length > 0;
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(() => firstChoice(options, variants));
  const [added, setAdded] = useState(false);
  const [noPanel, setNoPanel] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const soldOut = hasOptions
    ? variants.every((variant) => variant.stock === 0)
    : product.stock === 0;
  const variant = hasOptions
    ? (variants.find((candidate) =>
        options.every((option) => candidate.options[option.name] === selected[option.name]),
      ) ?? null)
    : null;
  const variantUnavailable = hasOptions && (!variant || variant.stock === 0);
  const price = variant?.price ?? product.price;

  useEffect(() => {
    if (!added) {
      return undefined;
    }
    const timer = setTimeout(() => setAdded(false), ADDED_MS);
    return () => clearTimeout(timer);
  }, [added]);

  // Focus moves into the picker when it opens, and back to the button (rendered again) when it closes.
  useEffect(() => {
    if (!open) {
      if (refocus.current) {
        refocus.current = false;
        toggle.current?.focus();
      }
      return undefined;
    }
    picker.current?.querySelector<HTMLElement>('button[aria-pressed="true"], button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        refocus.current = true;
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const add = () => {
    addToCart({
      productId: product.id,
      variantId: variant?.id ?? null,
      quantity: 1,
      name: product.name,
      optionsLabel: hasOptions ? options.map((option) => selected[option.name]).join(', ') : '',
      unitPrice: price,
      image: product.image,
      path: product.path,
    });
    const panel = openCartPanel();
    // The cart's side panel takes focus when it opens; otherwise it goes back to the card's button.
    refocus.current = !panel;
    setOpen(false);
    setAdded(true);
    setNoPanel(!panel);
  };

  const close = () => {
    refocus.current = true;
    setOpen(false);
  };

  return (
    <div className={classes('store-card-add', open && 'is-open')}>
      {open && (
        <div ref={picker} className="store-card-picker">
          {options.map((option) => (
            <fieldset key={option.name} className="store-card-option">
              <legend className="store-card-option-name">{option.name}</legend>
              <div className="store-option-values">
                {option.values.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="store-chip store-chip-sm"
                    aria-pressed={selected[option.name] === value}
                    onClick={() => setSelected({ ...selected, [option.name]: value })}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="store-card-picker-actions">
            <button
              type="button"
              className="store-card-add-button is-primary"
              disabled={variantUnavailable}
              onClick={add}
            >
              {variantUnavailable ? (
                !variant ? (
                  'Not available'
                ) : (
                  'Sold out'
                )
              ) : (
                <>
                  Add <span className="store-card-add-price">{money(price)}</span>
                </>
              )}
            </button>
            <button
              type="button"
              className="store-card-picker-close"
              aria-label="Close"
              onClick={close}
            >
              ×
            </button>
          </div>
        </div>
      )}
      {!open && (
        <button
          ref={toggle}
          type="button"
          // `className` styles this button (models pass button classes, 2026-11-09), not the box around it.
          className={classes('store-card-add-button', added && 'is-added', className)}
          disabled={soldOut}
          onClick={() => (hasOptions ? setOpen(true) : add())}
        >
          {soldOut ? (
            'Sold out'
          ) : added ? (
            <>
              <CheckIcon />
              Added
            </>
          ) : (
            <>
              <PlusIcon />
              {label}
            </>
          )}
        </button>
      )}
      <output className="sr-only">{added ? `${product.name} added to your cart` : ''}</output>
      {noPanel && (
        <a className="store-card-view-cart" href="/cart">
          View cart
        </a>
      )}
    </div>
  );
}

// --- <ShopSearch> -------------------------------------------------------------------------------------------------

export interface ShopSearchViewProps {
  /** What each product is found by; `path` is its page, which its card links to. */
  products: { id: string; path: string | null; text: string; category: string | null }[];
  categories: { id: string; slug: string; name: string }[];
  placeholder: string;
  allLabel: string;
  /** The shop page's own path: the "All" link. */
  shopPath: string;
  className?: string;
}

/** Lower case without accents, so "creme" finds "Crème". */
export function normalized(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** The product a link opens, by its page (`/shop/rings`, or under a folder like `/repo/shop/rings`). */
function productAt(href: string, byPath: Map<string, string>): string | null {
  const path = href.split(/[?#]/)[0]!.replace(/(.)\/$/, '$1');
  const exact = byPath.get(path);
  if (exact) {
    return exact;
  }
  for (const [candidate, id] of byPath) {
    if (path.endsWith(candidate)) {
      return id;
    }
  }
  return null;
}

/**
 * The page's own product cards in the results, by product id, and every element around them (a category's heading and
 * grid) with the products it holds. A card is the highest ancestor of a link to the product's page that holds no other
 * product's link, so any card markup works, grouped by category or not.
 */
function layoutOf(
  results: HTMLElement,
  products: ShopSearchViewProps['products'],
): { cards: Map<HTMLElement, string>; groups: Map<HTMLElement, Set<string>> } {
  const byPath = new Map(
    products.flatMap((product) => (product.path ? [[product.path, product.id] as const] : [])),
  );
  const holds = new Map<HTMLElement, Set<string>>();
  const links: [HTMLElement, string][] = [];
  for (const link of results.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const id = productAt(link.getAttribute('href') ?? '', byPath);
    if (!id) {
      continue;
    }
    links.push([link, id]);
    for (let element: HTMLElement | null = link; element && element !== results;) {
      const ids = holds.get(element) ?? new Set<string>();
      ids.add(id);
      holds.set(element, ids);
      element = element.parentElement;
    }
  }
  const cards = new Map<HTMLElement, string>();
  for (const [link, id] of links) {
    let card = link;
    while (
      card.parentElement &&
      card.parentElement !== results &&
      holds.get(card.parentElement)?.size === 1
    ) {
      card = card.parentElement;
    }
    cards.set(card, id);
  }
  // Elements around several cards (a category's heading and grid, the grid itself); a card's insides hold one.
  const groups = new Map([...holds].filter(([, ids]) => ids.size > 1));
  return { cards, groups };
}

function readCategory(categories: ShopSearchViewProps['categories']): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  let wanted = new URLSearchParams(window.location.search).get('category');
  try {
    wanted ??= decodeURIComponent(window.location.hash.slice(1));
  } catch {
    // A malformed hash: no category.
  }
  return categories.find((category) => category.slug === wanted)?.id ?? null;
}

export function ShopSearchView({
  products,
  categories,
  placeholder,
  allLabel,
  shopPath,
  className,
}: ShopSearchViewProps) {
  const [query, setQuery] = useState('');
  // A link from elsewhere (`/shop#rings`, `/shop?category=rings`) opens on that category. Null while prerendering.
  const [category, setCategory] = useState<string | null>(() => readCategory(categories));
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = useMemo(
    () => categories.filter((entry) => products.some((product) => product.category === entry.id)),
    [categories, products],
  );
  const terms = normalized(query).split(/\s+/).filter(Boolean);
  const matches = products.filter(
    (product) =>
      (category === null || product.category === category) &&
      terms.every((term) => product.text.includes(term)),
  );
  const filtering = terms.length > 0 || category !== null;

  // The cards are the page's own (prerendered, so search engines and buyers without JavaScript see every product):
  // this only hides the ones that don't match, and a group (a category's heading and grid) with none left.
  const matchKey = filtering ? matches.map((product) => product.id).join(',') : '*';
  useEffect(() => {
    const results = root.current
      ?.closest('[data-orngpages-shop]')
      ?.querySelector<HTMLElement>('[data-orngpages-shop-results]');
    if (!results) {
      return;
    }
    const { cards, groups } = layoutOf(results, products);
    const visible = new Set(
      matchKey === '*' ? products.map((product) => product.id) : matchKey.split(','),
    );
    for (const [card, id] of cards) {
      card.hidden = !visible.has(id);
    }
    for (const [group, ids] of groups) {
      group.hidden = ![...ids].some((id) => visible.has(id));
    }
  }, [matchKey, products]);

  const pick = (id: string | null, slug: string | null) => {
    setCategory(id);
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${slug ? `#${encodeURIComponent(slug)}` : ''}`,
    );
  };

  const clear = () => {
    setQuery('');
    pick(null, null);
    input.current?.focus();
  };

  return (
    <div ref={root} className={classes('shop-search-bar', className)}>
      <div className="shop-search-field">
        <svg
          className="shop-search-icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={input}
          className="shop-search-input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder={placeholder}
          aria-label={placeholder}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault();
              setQuery('');
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="shop-search-clear"
            aria-label="Clear the search"
            onClick={() => {
              setQuery('');
              input.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>
      {shown.length > 1 && (
        <nav className="shop-search-categories" aria-label="Categories">
          <a
            className="store-chip store-chip-sm"
            href={shopPath}
            aria-current={category === null ? 'true' : undefined}
            onClick={(event) => {
              event.preventDefault();
              pick(null, null);
            }}
          >
            {allLabel}
          </a>
          {shown.map((entry) => (
            <a
              key={entry.id}
              className="store-chip store-chip-sm"
              href={`#${entry.slug}`}
              aria-current={category === entry.id ? 'true' : undefined}
              onClick={(event) => {
                event.preventDefault();
                pick(entry.id, entry.slug);
              }}
            >
              {entry.name}
            </a>
          ))}
        </nav>
      )}
      <p className="shop-search-count" aria-live="polite">
        {filtering && matches.length > 0
          ? `${matches.length} ${matches.length === 1 ? 'product' : 'products'}`
          : ''}
      </p>
      {filtering && matches.length === 0 && (
        <div className="shop-search-empty">
          <p className="shop-search-empty-title">
            {terms.length > 0 ? `Nothing matches "${query.trim()}"` : 'Nothing here yet'}
          </p>
          <p className="shop-search-empty-note">Try another word, or browse everything we have.</p>
          <button type="button" className="store-card-add-button" onClick={clear}>
            Show all products
          </button>
        </div>
      )}
    </div>
  );
}
