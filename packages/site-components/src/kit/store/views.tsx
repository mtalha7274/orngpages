import type {
  Fulfilment,
  PaymentChoice,
  PlaceOrderRequest,
  PublicOrder,
  Quote,
  QuoteLine,
  StoreInfo,
} from '@repo/shared/app';
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addToCart,
  CART_MAX_QUANTITY,
  type CartItem,
  cartCount,
  clearCart,
  refreshCartPrices,
  setCartQuantity,
  useCart,
} from './cart';
import { moneyFormatter, type StoreError, storeApi } from './client';

/**
 * DYNAMIC-SITES-PLAN §6, §13.1, DY3.3–3.8: the store islands. Platform code: the AI places them and styles them through
 * `className` and the theme, but can't change what they do. Each is rendered once while prerendering (the same HTML
 * as before, so a page without JavaScript still shows everything) and again in the browser from the props serialized
 * next to it (`islands-browser.ts`).
 */

const FULFILMENT_LABELS: Record<Fulfilment, string> = {
  PICKUP: 'Pickup',
  DELIVERY: 'Local delivery',
  SHIPPING: 'Shipping',
};

const READY_LABELS: Record<Fulfilment, string> = {
  PICKUP: 'Ready for pickup',
  DELIVERY: 'Out for delivery',
  SHIPPING: 'Shipped',
};

const QUOTE_DELAY_MS = 250;

/** PLAN-MODE-PLAN PM8: "Add to cart" asks the page's cart button to open its side panel. Islands are separate roots,
 * so they talk through a window event. */
const CART_OPEN_EVENT = 'orngpages:cart-open';

/** Asks the cart button's side panel to open; false when no cart button is listening (PROTOTYPE-QUALITY-PLAN PQ1.3:
 * a header without one left "View cart" doing nothing, so the caller then goes to the cart page instead). */
export function openCartPanel(): boolean {
  return !window.dispatchEvent(new Event(CART_OPEN_EVENT, { cancelable: true }));
}

/** DY4.5: back from Stripe without paying: the checkout link carries the order to release. */
function readReleased(): { id: string; token: string } | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  const id = params.get('released');
  const token = params.get('t');
  return id && token ? { id, token } : null;
}

export function classes(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

const linesOf = (items: CartItem[]) =>
  items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
  }));

function lineProblem(line: QuoteLine | undefined): string | null {
  if (!line?.problem) {
    return null;
  }
  return line.problem.kind === 'unavailable'
    ? 'No longer available'
    : `Only ${line.problem.available} left`;
}

/** The server's price for the cart, refreshed shortly after it changes. */
function useQuote(items: CartItem[], fulfilment?: Fulfilment) {
  const [result, setResult] = useState<{ key: string; quote: Quote | null; error: string | null }>({
    key: '',
    quote: null,
    error: null,
  });
  const key = JSON.stringify([linesOf(items), fulfilment ?? null]);
  useEffect(() => {
    if (items.length === 0) {
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      storeApi
        .quote({ lines: linesOf(items), fulfilment })
        .then((quote) => {
          if (!cancelled) {
            setResult({ key, quote, error: null });
            refreshCartPrices(quote.lines);
          }
          return undefined;
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            setResult({ key, quote: null, error: (error as Error).message });
          }
        });
    }, QUOTE_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `key` covers the lines and the fulfilment; names and prices refreshed from a quote don't re-quote.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const settled = result.key === key;
  return {
    quote: items.length > 0 ? result.quote : null,
    error: items.length > 0 && settled ? result.error : null,
    loading: items.length > 0 && !settled,
    setQuote: (quote: Quote) => setResult({ key, quote, error: null }),
  };
}

// --- <ProductOptions> ---------------------------------------------------------------------------------------------

export interface ProductOptionsViewProps {
  currency: string;
  locale: string;
  product: {
    id: string;
    name: string;
    price: number;
    stock: number | null;
    image: string | null;
    path: string | null;
  };
  options: { name: string; values: string[] }[];
  variants: {
    id: string;
    options: Record<string, string>;
    price: number | null;
    stock: number | null;
  }[];
  addLabel: string;
  className?: string;
}

export function ProductOptionsView({
  currency,
  locale,
  product,
  options,
  variants,
  addLabel,
  className,
}: ProductOptionsViewProps) {
  const money = moneyFormatter(currency, locale);
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(options.map((option) => [option.name, option.values[0] ?? ''])),
  );
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const hasOptions = options.length > 0;
  const variant = hasOptions
    ? (variants.find((candidate) =>
        options.every((option) => candidate.options[option.name] === selected[option.name]),
      ) ?? null)
    : null;
  const unavailable = hasOptions && !variant;
  const price = variant?.price ?? product.price;
  const stock = hasOptions ? (variant?.stock ?? null) : product.stock;
  const soldOut = unavailable || stock === 0;
  const maxQuantity = Math.max(1, Math.min(CART_MAX_QUANTITY, stock ?? CART_MAX_QUANTITY));
  const showPrice = variants.some(
    (candidate) => candidate.price !== null && candidate.price !== product.price,
  );
  const optionsLabel = hasOptions ? options.map((option) => selected[option.name]).join(', ') : '';

  const add = () => {
    addToCart({
      productId: product.id,
      variantId: variant?.id ?? null,
      quantity: Math.min(quantity, maxQuantity),
      name: product.name,
      optionsLabel,
      unitPrice: price,
      image: product.image,
      path: product.path,
    });
    setAdded(true);
    openCartPanel();
  };

  return (
    <div className={classes('store-options', className)}>
      {options.map((option) => (
        <fieldset key={option.name} className="store-option">
          <legend className="label">{option.name}</legend>
          <div className="store-option-values">
            {option.values.map((value) => (
              <button
                key={value}
                type="button"
                className="store-chip"
                aria-pressed={selected[option.name] === value}
                onClick={() => {
                  setSelected({ ...selected, [option.name]: value });
                  setAdded(false);
                }}
              >
                {value}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      {showPrice && !unavailable && (
        <p className="price store-options-price">
          <span className="price-now">{money(price)}</span>
        </p>
      )}
      {!soldOut && stock !== null && stock <= 5 && <p className="store-note">Only {stock} left</p>}
      <div className="store-add-row">
        <label className="store-qty">
          <span className="sr-only">Quantity</span>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={maxQuantity}
            value={quantity}
            disabled={soldOut}
            onChange={(event) =>
              setQuantity(Math.max(1, Math.min(maxQuantity, Number(event.target.value) || 1)))
            }
          />
        </label>
        <button type="button" className="btn btn-lg store-add" disabled={soldOut} onClick={add}>
          {unavailable ? 'Not available' : soldOut ? 'Sold out' : addLabel}
        </button>
      </div>
      {added && (
        <output className="store-added">
          Added to your cart.{' '}
          <a
            href="/cart"
            onClick={(event) => {
              if (openCartPanel()) {
                event.preventDefault();
              }
            }}
          >
            View cart
          </a>
        </output>
      )}
      <noscript>
        <p className="store-note">
          To order online, turn on JavaScript. Or get in touch and we&apos;ll take your order.
        </p>
      </noscript>
    </div>
  );
}

// --- <CartButton> -------------------------------------------------------------------------------------------------

export interface CartButtonViewProps {
  label: string;
  className?: string;
  /** PM8: open the cart (and checkout) in a side panel instead of going to the cart page. On by default. */
  drawer?: boolean;
  /** For the side panel's cart and checkout. */
  currency?: string;
  locale?: string;
  shopPath?: string;
}

export function CartButtonView({
  label,
  className,
  drawer = true,
  currency = 'USD',
  locale = 'en-US',
  shopPath = '/shop',
}: CartButtonViewProps) {
  const count = cartCount(useCart());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!drawer) {
      return undefined;
    }
    // Cancelling the event tells the sender the panel took it (openCartPanel).
    const show = (event: Event) => {
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener(CART_OPEN_EVENT, show);
    return () => window.removeEventListener(CART_OPEN_EVENT, show);
  }, [drawer]);

  return (
    <>
      <a
        // Without JavaScript (and with `drawer={false}`) it's the cart page.
        href="/cart"
        className={classes('cart-button', className)}
        aria-label={count > 0 ? `${label}, ${count} ${count === 1 ? 'item' : 'items'}` : label}
        aria-haspopup={drawer ? 'dialog' : undefined}
        onClick={(event) => {
          if (drawer) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <svg
          className="icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 7h12l-1 13H7L6 7Z" />
          <path d="M9 7a3 3 0 0 1 6 0" />
        </svg>
        <span className="cart-button-label">{label}</span>
        {count > 0 && <span className="cart-count">{count}</span>}
      </a>
      {drawer && open && (
        <CartDrawer
          currency={currency}
          locale={locale}
          shopPath={shopPath}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * PM8: the cart as a side panel over the page, with checkout in the same panel: the buyer never leaves the page
 * they were shopping on until they pay. Escape, the backdrop and × close it; the cart and checkout pages still exist
 * for links and for browsers without JavaScript.
 */
function CartDrawer({
  currency,
  locale,
  shopPath,
  onClose,
}: {
  currency: string;
  locale: string;
  shopPath: string;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'cart' | 'checkout'>('cart');
  const panel = useRef<HTMLDialogElement>(null);
  // Set up once per opening, so a cart change (a new count) never moves focus back to the panel.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, []);

  const go = (next: 'cart' | 'checkout') => {
    setStep(next);
    panel.current?.scrollTo({ top: 0 });
  };

  return createPortal(
    <div className="cart-drawer-root">
      <button
        type="button"
        className="cart-drawer-backdrop"
        aria-label="Close the cart"
        tabIndex={-1}
        onClick={onClose}
      />
      <dialog
        ref={panel}
        open
        className="cart-drawer"
        aria-modal="true"
        aria-label={step === 'cart' ? 'Your cart' : 'Checkout'}
        tabIndex={-1}
      >
        <div className="cart-drawer-header">
          {step === 'checkout' ? (
            <button type="button" className="store-link-button" onClick={() => go('cart')}>
              ← Cart
            </button>
          ) : (
            <span />
          )}
          <h2 className="cart-drawer-title">{step === 'cart' ? 'Your cart' : 'Checkout'}</h2>
          <button type="button" className="cart-drawer-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="cart-drawer-body">
          {step === 'cart' ? (
            <CartView
              currency={currency}
              locale={locale}
              shopPath={shopPath}
              checkoutPath="/checkout"
              onCheckout={() => go('checkout')}
              onBrowse={onClose}
            />
          ) : (
            <CheckoutView
              currency={currency}
              locale={locale}
              cartPath="/cart"
              shopPath={shopPath}
              onBack={() => go('cart')}
            />
          )}
        </div>
      </dialog>
    </div>,
    document.body,
  );
}

// --- <Cart> -------------------------------------------------------------------------------------------------------

export interface CartViewProps {
  currency: string;
  locale: string;
  shopPath: string;
  checkoutPath: string;
  className?: string;
  /** PM8: in the side panel, Checkout moves to the panel's checkout step instead of the checkout page. */
  onCheckout?: () => void;
  /** PM8: in the side panel, "Browse the shop" closes it. */
  onBrowse?: () => void;
}

function QuantityStepper({ item }: { item: CartItem }) {
  return (
    <div className="store-stepper">
      <button
        type="button"
        aria-label={`One less ${item.name}`}
        onClick={() => setCartQuantity(item.productId, item.variantId, item.quantity - 1)}
      >
        −
      </button>
      <span aria-live="polite">{item.quantity}</span>
      <button
        type="button"
        aria-label={`One more ${item.name}`}
        disabled={item.quantity >= CART_MAX_QUANTITY}
        onClick={() => setCartQuantity(item.productId, item.variantId, item.quantity + 1)}
      >
        +
      </button>
    </div>
  );
}

export function CartView({
  currency,
  locale,
  shopPath,
  checkoutPath,
  className,
  onCheckout,
  onBrowse,
}: CartViewProps) {
  const money = moneyFormatter(currency, locale);
  const items = useCart();
  const { quote, error, loading } = useQuote(items);
  const lineFor = (item: CartItem) =>
    quote?.lines.find(
      (line) => line.productId === item.productId && line.variantId === item.variantId,
    );
  const subtotal =
    quote?.subtotal ?? items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const canCheckout =
    quote !== null && quote.open && quote.lines.every((line) => line.problem === null);

  if (items.length === 0) {
    return (
      <div className={classes('cart', 'cart-empty', className)}>
        <p className="lead">Your cart is empty.</p>
        <a
          className="btn"
          href={shopPath}
          onClick={(event) => {
            // Already on a shop page: just close the panel.
            if (onBrowse && window.location.pathname.startsWith(shopPath)) {
              event.preventDefault();
              onBrowse();
            }
          }}
        >
          Browse the shop
        </a>
      </div>
    );
  }
  return (
    <div className={classes('cart', className)}>
      <ul className="cart-lines plain-list">
        {items.map((item) => {
          const problem = lineProblem(lineFor(item));
          return (
            <li key={`${item.productId}:${item.variantId ?? ''}`} className="cart-line">
              {item.image ? (
                <img className="cart-line-image" src={item.image} alt="" loading="lazy" />
              ) : (
                <span className="cart-line-image" aria-hidden="true" />
              )}
              <div className="cart-line-body">
                {item.path ? <a href={item.path}>{item.name}</a> : <span>{item.name}</span>}
                {item.optionsLabel && <span className="muted">{item.optionsLabel}</span>}
                <span className="muted">{money(item.unitPrice)} each</span>
                {problem && <span className="store-problem">{problem}</span>}
              </div>
              <div className="cart-line-actions">
                <QuantityStepper item={item} />
                <button
                  type="button"
                  className="store-link-button"
                  onClick={() => setCartQuantity(item.productId, item.variantId, 0)}
                >
                  Remove
                </button>
              </div>
              <strong className="cart-line-total">{money(item.unitPrice * item.quantity)}</strong>
            </li>
          );
        })}
      </ul>
      <div className="cart-summary">
        <div className="store-row">
          <span>Subtotal</span>
          <strong>{money(subtotal)}</strong>
        </div>
        <p className="muted store-note">Delivery, shipping and tax are worked out at checkout.</p>
        {quote && !quote.open && (
          <p className="store-problem">Ordering is paused right now. Please check back soon.</p>
        )}
        {error && <p className="store-problem">{error}</p>}
        {canCheckout ? (
          onCheckout ? (
            <button type="button" className="btn btn-lg store-checkout-link" onClick={onCheckout}>
              Checkout
            </button>
          ) : (
            <a className="btn btn-lg store-checkout-link" href={checkoutPath}>
              Checkout
            </a>
          )
        ) : (
          <button type="button" className="btn btn-lg" disabled>
            {loading ? 'Checking prices…' : 'Checkout'}
          </button>
        )}
      </div>
    </div>
  );
}

// --- <Checkout> ---------------------------------------------------------------------------------------------------

export interface CheckoutViewProps {
  currency: string;
  locale: string;
  cartPath: string;
  shopPath: string;
  className?: string;
  /** PM8: in the side panel, "Back to the cart" returns to the panel's cart step. */
  onBack?: () => void;
}

interface TurnstileApi {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id?: string) => void;
}

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function loadTurnstile(): Promise<TurnstileApi> {
  const existing = (window as { turnstile?: TurnstileApi }).turnstile;
  if (existing) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.addEventListener('load', () => {
      const api = (window as { turnstile?: TurnstileApi }).turnstile;
      if (api) {
        resolve(api);
      } else {
        reject(new Error('Turnstile did not load'));
      }
    });
    script.addEventListener('error', () => reject(new Error('Turnstile did not load')));
    document.head.append(script);
  });
}

/** Cloudflare's check on platform hosts; nothing on custom domains (the server knows which). */
function useTurnstile(siteKey: string | null) {
  // A callback ref (state), so the widget renders once its box is on the page.
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [widget, setWidget] = useState<{ api: TurnstileApi; id: string } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (!siteKey || !element || widget) {
      return;
    }
    loadTurnstile()
      .then((api) => {
        setWidget({
          api,
          id: api.render(element, {
            sitekey: siteKey,
            action: 'store-order',
            callback: (value: string) => setToken(value),
            'expired-callback': () => setToken(null),
          }),
        });
        return undefined;
      })
      .catch(() => setToken(null));
  }, [siteKey, element, widget]);
  const reset = () => {
    setToken(null);
    widget?.api.reset(widget.id);
  };
  return { setElement, token, reset };
}

interface CheckoutForm {
  name: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  note: string;
  website: string;
}

const EMPTY_FORM: CheckoutForm = {
  name: '',
  email: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  note: '',
  website: '',
};

function Field({
  label,
  children,
  optional,
}: {
  label: string;
  children: ReactNode;
  optional?: boolean;
}) {
  return (
    <label className="field">
      <span className="label">
        {label}
        {optional && <span className="muted"> (optional)</span>}
      </span>
      {children}
    </label>
  );
}

function Totals({ quote, money }: { quote: Quote; money: (cents: number) => string }) {
  return (
    <div className="store-totals">
      <div className="store-row">
        <span>Subtotal</span>
        <span>{money(quote.subtotal)}</span>
      </div>
      {quote.fulfilment !== 'PICKUP' && (
        <div className="store-row">
          <span>{FULFILMENT_LABELS[quote.fulfilment]}</span>
          <span>{quote.fee === 0 ? 'Free' : money(quote.fee)}</span>
        </div>
      )}
      {quote.taxMode === 'added' && (
        <div className="store-row">
          <span>Tax</span>
          <span>{money(quote.tax)}</span>
        </div>
      )}
      <div className="store-row store-total">
        <span>Total</span>
        <strong>{money(quote.total)}</strong>
      </div>
      {quote.taxMode === 'included' && <p className="muted store-note">Prices include tax.</p>}
    </div>
  );
}

/**
 * STORE-RETURN-PLAN SR4.1: ordering is paused (the owner's switch, no plan, or the month's orders limit), so checkout
 * sends the cart as an order request through the site's own lead form instead of a dead end. The owner gets it in
 * Leads and confirms it with the buyer; nothing is charged and no stock is taken.
 */
function OrderRequestForm({
  form,
  items,
  money,
  turnstileSiteKey,
  className,
}: {
  form: NonNullable<StoreInfo['requestForm']>;
  items: CartItem[];
  money: (cents: number) => string;
  turnstileSiteKey: string | null;
  className?: string;
}) {
  const [fields, setFields] = useState({ name: '', email: '', phone: '', note: '' });
  const [startedAt] = useState(() => Date.now());
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const { setElement: turnstileBox, token: turnstileToken, reset } = useTurnstile(turnstileSiteKey);
  const set = (key: keyof typeof fields) => (event: { target: { value: string } }) =>
    setFields({ ...fields, [key]: event.target.value });
  const lines = items
    .map(
      (item) =>
        `${item.quantity} x ${item.name}${item.optionsLabel ? ` (${item.optionsLabel})` : ''}: ${money(item.unitPrice * item.quantity)}`,
    )
    .join('\n');

  if (state === 'sent') {
    return (
      <div className={classes('checkout', 'checkout-request-sent', className)}>
        <p className="lead">Your order request is sent.</p>
        <p className="store-note">
          We&apos;ll get back to you to confirm it. Nothing has been charged.
        </p>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setState('sending');
    setError(null);
    try {
      const response = await fetch('/_forms/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          formKey: form.formKey,
          _t: String(startedAt),
          company: '',
          name: fields.name,
          email: fields.email,
          ...(form.phone === 'hidden' ? {} : { phone: fields.phone }),
          message: `Order request:\n${lines}${fields.note.trim() ? `\n\n${fields.note.trim()}` : ''}`,
          ...(turnstileToken ? { 'cf-turnstile-response': turnstileToken } : {}),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? "That didn't send. Please try again.");
      }
      setState('sent');
    } catch (failure) {
      reset();
      setError((failure as Error).message);
      setState('idle');
    }
  };

  return (
    <form
      className={classes('checkout', 'checkout-request', className)}
      onSubmit={(event) => void submit(event)}
    >
      <div className="checkout-form stack">
        <p className="store-problem">
          Ordering online is paused right now. Send your order as a request and we&apos;ll confirm
          it with you.
        </p>
        <fieldset className="stack">
          <legend className="checkout-heading">Your details</legend>
          <Field label="Name">
            <input
              className="input"
              required
              maxLength={100}
              autoComplete="name"
              value={fields.name}
              onChange={set('name')}
            />
          </Field>
          <Field label="Email">
            <input
              className="input"
              type="email"
              required={form.phone !== 'required'}
              maxLength={254}
              autoComplete="email"
              value={fields.email}
              onChange={set('email')}
            />
          </Field>
          {form.phone !== 'hidden' && (
            <Field label={form.phone === 'required' ? 'Phone' : 'Phone (optional)'}>
              <input
                className="input"
                type="tel"
                required={form.phone === 'required'}
                maxLength={30}
                autoComplete="tel"
                value={fields.phone}
                onChange={set('phone')}
              />
            </Field>
          )}
          <Field label="Anything else? (optional)">
            <textarea
              className="input"
              rows={3}
              maxLength={1000}
              value={fields.note}
              onChange={set('note')}
            />
          </Field>
        </fieldset>
        {turnstileSiteKey && <div ref={turnstileBox} className="store-turnstile" />}
        {error && (
          <p className="store-problem" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="btn btn-lg"
          disabled={state === 'sending' || (Boolean(turnstileSiteKey) && !turnstileToken)}
        >
          {state === 'sending' ? 'Sending…' : 'Send order request'}
        </button>
      </div>
      <aside className="checkout-summary stack">
        <p className="checkout-heading">Your order</p>
        <p className="store-note" style={{ whiteSpace: 'pre-line' }}>
          {lines}
        </p>
      </aside>
    </form>
  );
}

export function CheckoutView({
  currency,
  locale,
  cartPath,
  shopPath,
  className,
  onBack,
}: CheckoutViewProps) {
  const money = moneyFormatter(currency, locale);
  const items = useCart();
  const [info, setInfo] = useState<StoreInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Fulfilment | null>(null);
  const fulfilment = chosen ?? info?.fulfilments[0];
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice | null>(null);
  const payment = paymentChoice ?? info?.payments[0]?.choice;
  const paymentOption = info?.payments.find((option) => option.choice === payment);
  const { quote, error: quoteError, loading, setQuote } = useQuote(items, fulfilment);
  const [form, setForm] = useState<CheckoutForm>(EMPTY_FORM);
  const [startedAt] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  // Islands render fresh in the browser (no hydration), so reading the URL while rendering is safe.
  const [released] = useState(readReleased);
  const [message, setMessage] = useState<string | null>(() =>
    released ? 'Payment cancelled. Nothing was charged, and your cart is still here.' : null,
  );
  const [confirmEmail, setConfirmEmail] = useState<{ email: string; orderId: string } | null>(null);
  const [resent, setResent] = useState<'idle' | 'sending' | 'sent'>('idle');
  /** SR4.1: the server paused ordering at the last step (the month's orders limit). */
  const [pausedNow, setPausedNow] = useState(false);
  const {
    setElement: turnstileBox,
    token: turnstileToken,
    reset: resetTurnstile,
  } = useTurnstile(info?.turnstileSiteKey ?? null);

  useEffect(() => {
    storeApi
      .info()
      .then(setInfo)
      .catch((error: unknown) => setInfoError((error as Error).message));
    if (released) {
      // The held stock goes back now (not in 35 minutes), so trying again finds it.
      window.history.replaceState(null, '', window.location.pathname);
      void storeApi.release(released.id, released.token).catch(() => undefined);
    }
  }, [released]);

  const set = (key: keyof CheckoutForm) => (event: { target: { value: string } }) =>
    setForm({ ...form, [key]: event.target.value });
  const needsAddress = fulfilment === 'DELIVERY' || fulfilment === 'SHIPPING';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!quote || !fulfilment || sending) {
      return;
    }
    setSending(true);
    setMessage(null);
    const request: PlaceOrderRequest = {
      lines: linesOf(items),
      fulfilment,
      customer: { name: form.name, email: form.email, phone: form.phone || undefined },
      address: needsAddress
        ? {
            line1: form.line1,
            line2: form.line2 || undefined,
            city: form.city,
            region: form.region || undefined,
            postalCode: form.postalCode,
          }
        : undefined,
      note: form.note || undefined,
      payment,
      expectedTotal: quote.total,
      website: form.website || undefined,
      startedAt,
      turnstileToken: turnstileToken ?? undefined,
    };
    try {
      const result = await storeApi.placeOrder(request);
      if (result.status === 'redirect') {
        // To the owner's Stripe. The cart stays until the payment goes through (the order page clears it).
        window.location.assign(result.url);
        return;
      }
      clearCart();
      if (result.status === 'placed') {
        window.location.assign(result.orderUrl);
        return;
      }
      setConfirmEmail({ email: result.email, orderId: result.orderId });
    } catch (error) {
      const failure = error as StoreError;
      if (failure.quote) {
        setQuote(failure.quote);
        refreshCartPrices(failure.quote.lines);
      }
      if (failure.code === 'VERIFICATION_FAILED') {
        resetTurnstile();
      }
      if (failure.code === 'NOT_AVAILABLE' && info?.requestForm) {
        setPausedNow(true);
      }
      setMessage(failure.message);
    } finally {
      setSending(false);
    }
  };

  const summary = useMemo(
    () =>
      items.map((item) => ({
        item,
        problem: lineProblem(
          quote?.lines.find(
            (line) => line.productId === item.productId && line.variantId === item.variantId,
          ),
        ),
      })),
    [items, quote],
  );

  if (confirmEmail) {
    return (
      <div className={classes('checkout', 'checkout-done', className)} aria-live="polite">
        <h2>Check your email</h2>
        <p className="lead">
          We sent a link to <strong>{confirmEmail.email}</strong>. Open it within 24 hours to
          confirm your order. Nothing is ordered until you do.
        </p>
        <p className="store-note">
          {resent === 'sent' ? (
            'Sent again. Check your spam folder too.'
          ) : (
            <>
              Didn&apos;t get it?{' '}
              <button
                type="button"
                className="store-link-button"
                disabled={resent === 'sending'}
                onClick={() => {
                  setResent('sending');
                  storeApi
                    .resend(confirmEmail.orderId)
                    .then(() => setResent('sent'))
                    .catch(() => setResent('idle'));
                }}
              >
                Send it again
              </button>
            </>
          )}
        </p>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className={classes('checkout', 'cart-empty', className)}>
        <p className="lead">Your cart is empty.</p>
        <a className="btn" href={shopPath}>
          Browse the shop
        </a>
      </div>
    );
  }
  const closed =
    info !== null && (!info.open || info.fulfilments.length === 0 || info.payments.length === 0);
  if ((closed || pausedNow) && info?.requestForm) {
    return (
      <OrderRequestForm
        form={info.requestForm}
        items={items}
        money={money}
        turnstileSiteKey={info.turnstileSiteKey}
        className={className}
      />
    );
  }
  const blocked =
    !quote || !quote.ok || closed || (Boolean(info?.turnstileSiteKey) && !turnstileToken);

  return (
    <form
      className={classes('checkout', className)}
      onSubmit={(event) => void submit(event)}
      noValidate={false}
    >
      <div className="checkout-form stack">
        <fieldset className="stack">
          <legend className="checkout-heading">Your details</legend>
          <Field label="Name">
            <input
              className="input"
              required
              maxLength={120}
              autoComplete="name"
              value={form.name}
              onChange={set('name')}
            />
          </Field>
          <Field label="Email">
            <input
              className="input"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={form.email}
              onChange={set('email')}
            />
          </Field>
          <Field label="Phone" optional>
            <input
              className="input"
              type="tel"
              maxLength={30}
              autoComplete="tel"
              value={form.phone}
              onChange={set('phone')}
            />
          </Field>
        </fieldset>

        {info && info.fulfilments.length > 1 && (
          <fieldset className="stack">
            <legend className="checkout-heading">How you get it</legend>
            <div className="store-choices">
              {info.fulfilments.map((option) => (
                <label key={option} className="store-choice">
                  <input
                    type="radio"
                    name="fulfilment"
                    value={option}
                    checked={fulfilment === option}
                    onChange={() => setChosen(option)}
                  />
                  <span>{FULFILMENT_LABELS[option]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {fulfilment === 'PICKUP' &&
          info?.pickup &&
          (info.pickup.address || info.pickup.instructions) && (
            <p className="store-note">
              {info.pickup.address && <>Pickup from {info.pickup.address}. </>}
              {info.pickup.instructions}
            </p>
          )}
        {fulfilment === 'DELIVERY' && info?.delivery?.area && (
          <p className="store-note">We deliver to {info.delivery.area}.</p>
        )}

        {info && info.payments.length > 1 && (
          <fieldset className="stack">
            <legend className="checkout-heading">How you pay</legend>
            <div className="store-choices">
              {info.payments.map((option) => (
                <label key={option.choice} className="store-choice">
                  <input
                    type="radio"
                    name="payment"
                    value={option.choice}
                    checked={payment === option.choice}
                    onChange={() => setPaymentChoice(option.choice)}
                  />
                  <span>{option.choice === 'CARD' ? 'Pay now by card' : option.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {needsAddress && (
          <fieldset className="stack">
            <legend className="checkout-heading">
              {fulfilment === 'DELIVERY' ? 'Delivery address' : 'Shipping address'}
            </legend>
            <Field label="Address">
              <input
                className="input"
                required
                maxLength={200}
                autoComplete="address-line1"
                value={form.line1}
                onChange={set('line1')}
              />
            </Field>
            <Field label="Apartment, suite" optional>
              <input
                className="input"
                maxLength={200}
                autoComplete="address-line2"
                value={form.line2}
                onChange={set('line2')}
              />
            </Field>
            <div className="store-pair">
              <Field label="City">
                <input
                  className="input"
                  required
                  maxLength={100}
                  autoComplete="address-level2"
                  value={form.city}
                  onChange={set('city')}
                />
              </Field>
              <Field label="State or county" optional>
                <input
                  className="input"
                  maxLength={100}
                  autoComplete="address-level1"
                  value={form.region}
                  onChange={set('region')}
                />
              </Field>
            </div>
            <Field label="ZIP or postcode">
              <input
                className="input"
                required
                maxLength={20}
                autoComplete="postal-code"
                value={form.postalCode}
                onChange={set('postalCode')}
              />
            </Field>
          </fieldset>
        )}

        <Field label="Note" optional>
          <textarea
            className="input"
            maxLength={1000}
            rows={3}
            value={form.note}
            onChange={set('note')}
          />
        </Field>
        <div className="store-hp" aria-hidden="true">
          <label>
            Website
            <input
              tabIndex={-1}
              autoComplete="off"
              value={form.website}
              onChange={set('website')}
            />
          </label>
        </div>
      </div>

      <aside className="checkout-summary stack">
        <h2 className="checkout-heading">Your order</h2>
        <ul className="plain-list cart-lines">
          {summary.map(({ item, problem }) => (
            <li key={`${item.productId}:${item.variantId ?? ''}`} className="checkout-line">
              <span>
                {item.quantity} × {item.name}
                {item.optionsLabel && <span className="muted"> ({item.optionsLabel})</span>}
                {problem && <span className="store-problem"> {problem}</span>}
              </span>
              <span>{money(item.unitPrice * item.quantity)}</span>
            </li>
          ))}
        </ul>
        {quote && <Totals quote={quote} money={money} />}
        {payment !== 'CARD' && paymentOption && (
          <div className="store-note">
            <strong>{paymentOption.label}</strong>
            {paymentOption.instructions && (
              <p style={{ whiteSpace: 'pre-line' }}>{paymentOption.instructions}</p>
            )}
          </div>
        )}
        {payment === 'CARD' && (
          <p className="store-note">
            You&apos;ll pay securely on Stripe, then come back here.
            {info?.testMode && (
              <>
                {' '}
                <strong>Test mode:</strong> no real money moves. Use the card 4242 4242 4242 4242.
              </>
            )}
          </p>
        )}
        {info?.turnstileSiteKey && <div ref={turnstileBox} className="store-turnstile" />}
        {closed && (
          <p className="store-problem">Ordering is paused right now. Please check back soon.</p>
        )}
        {(message ?? quoteError ?? infoError) && (
          <p className="store-problem" role="alert">
            {message ?? quoteError ?? infoError}
          </p>
        )}
        <button type="submit" className="btn btn-lg" disabled={blocked || sending}>
          {sending
            ? payment === 'CARD'
              ? 'Going to payment…'
              : 'Placing your order…'
            : loading
              ? 'Checking prices…'
              : payment === 'CARD'
                ? 'Continue to payment'
                : 'Place order'}
        </button>
        {onBack ? (
          <button type="button" className="store-link-button" onClick={onBack}>
            Back to the cart
          </button>
        ) : (
          <a className="store-link-button" href={cartPath}>
            Back to the cart
          </a>
        )}
      </aside>
    </form>
  );
}

// --- <OrderStatus> ------------------------------------------------------------------------------------------------

export interface OrderStatusViewProps {
  locale: string;
  className?: string;
}

function orderHeadline(order: PublicOrder, justPaid: boolean): { title: string; body: string } {
  if (order.paymentMethod === 'STRIPE' && order.expired) {
    return { title: 'Payment not finished', body: 'Nothing was charged, and nothing was ordered.' };
  }
  if (order.awaitingPayment) {
    return justPaid
      ? {
          title: 'Confirming your payment…',
          body: 'This takes a few seconds. You can keep this page open.',
        }
      : {
          title: 'Waiting for your payment',
          body: "We'll confirm your order as soon as your payment goes through.",
        };
  }
  if (order.expired) {
    return {
      title: 'This order expired',
      body: "It wasn't confirmed within 24 hours, so nothing was ordered.",
    };
  }
  if (order.soldOut) {
    return {
      title: 'Sorry, this sold out',
      body: 'Something in this order sold out before you confirmed it, so nothing was ordered.',
    };
  }
  if (order.awaitingConfirmation) {
    return {
      title: 'Confirm your order',
      body: 'Your order is waiting for you. Confirm it to send it to us.',
    };
  }
  switch (order.status) {
    case 'NEW':
      return { title: 'Order received', body: "Thank you! We'll let you know when it's ready." };
    case 'READY':
      return { title: READY_LABELS[order.fulfilment], body: 'Your order is on its way to you.' };
    case 'COMPLETED':
      return { title: 'Order complete', body: 'Thank you for your order.' };
    default:
      return { title: 'Order cancelled', body: order.cancelMessage ?? 'This order was cancelled.' };
  }
}

function readOrderLink(): { id: string; token: string; paid: boolean } | null {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('o');
  const token = params.get('t');
  return id && token ? { id, token, paid: params.get('paid') === '1' } : null;
}

/** DY4.6: back from Stripe, the webhook usually lands within seconds; the page asks again a few times. */
const PAYMENT_POLL_MS = 3_000;
const PAYMENT_POLLS = 20;

export function OrderStatusView({ locale, className }: OrderStatusViewProps) {
  const [link] = useState(() => (typeof window === 'undefined' ? undefined : readOrderLink()));
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!link) {
      return undefined;
    }
    const state = { stopped: false };
    const load = async () => {
      for (let poll = 0; poll <= PAYMENT_POLLS; poll += 1) {
        // eslint-disable-next-line no-await-in-loop -- one request at a time, a few seconds apart
        const next = await storeApi.order(link.id, link.token);
        if (state.stopped) {
          return;
        }
        setOrder(next);
        if (next.paymentStatus === 'PAID') {
          clearCart();
        }
        if (!(next.awaitingPayment && link.paid)) {
          return;
        }
        // eslint-disable-next-line no-await-in-loop -- waiting between polls
        await new Promise((resolve) => {
          setTimeout(resolve, PAYMENT_POLL_MS);
        });
      }
    };
    load().catch((failure: unknown) => setError((failure as Error).message));
    return () => {
      state.stopped = true;
    };
  }, [link]);

  const confirm = async () => {
    if (!link) {
      return;
    }
    setConfirming(true);
    try {
      setOrder(await storeApi.confirm(link.id, link.token));
      setError(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setConfirming(false);
    }
  };

  if (link === undefined || (link && !order && !error)) {
    return (
      <div className={classes('order-status', className)}>
        <p className="lead">Loading your order…</p>
      </div>
    );
  }
  if (!link || !order) {
    return (
      <div className={classes('order-status', className)}>
        <h1>Order</h1>
        <p className="lead">
          {error ?? 'This link is incomplete. Open the link from your order email.'}
        </p>
      </div>
    );
  }
  const money = moneyFormatter(order.currency, locale);
  const headline = orderHeadline(order, link.paid);
  const active = !order.expired && !order.soldOut && order.status !== 'CANCELLED';
  return (
    <div className={classes('order-status', 'stack', className)}>
      <p className="eyebrow">Order #{order.number}</p>
      <h1>{headline.title}</h1>
      <p className="lead">{headline.body}</p>
      {order.awaitingConfirmation && !order.expired && (
        <button
          type="button"
          className="btn btn-lg"
          disabled={confirming}
          onClick={() => void confirm()}
        >
          {confirming ? 'Confirming…' : 'Confirm my order'}
        </button>
      )}
      {error && (
        <p className="store-problem" role="alert">
          {error}
        </p>
      )}
      <ul className="plain-list cart-lines">
        {order.lines.map((line) => (
          <li key={`${line.name}:${line.optionsLabel}:${line.unitPrice}`} className="checkout-line">
            <span>
              {line.quantity} × {line.name}
              {line.optionsLabel && <span className="muted"> ({line.optionsLabel})</span>}
            </span>
            <span>{money(line.lineTotal)}</span>
          </li>
        ))}
      </ul>
      <Totals
        money={money}
        quote={{
          currency: order.currency,
          lines: [],
          subtotal: order.subtotal,
          fee: order.fee,
          tax: order.tax,
          total: order.total,
          taxMode: order.taxMode,
          fulfilment: order.fulfilment,
          fulfilments: [order.fulfilment],
          ok: true,
          open: true,
        }}
      />
      <div className="store-note">
        <strong>{FULFILMENT_LABELS[order.fulfilment]}</strong>
        {order.pickup && (
          <p>
            {order.pickup.address}
            {order.pickup.instructions && (
              <>
                <br />
                {order.pickup.instructions}
              </>
            )}
          </p>
        )}
        {order.address && (
          <p>
            {order.customerName}
            <br />
            {order.address.line1}
            {order.address.line2 && (
              <>
                <br />
                {order.address.line2}
              </>
            )}
            <br />
            {[order.address.city, order.address.region, order.address.postalCode]
              .filter(Boolean)
              .join(', ')}
          </p>
        )}
      </div>
      {active && order.paymentStatus === 'UNPAID' && order.paymentMethod !== 'STRIPE' && (
        <div className="store-note">
          <strong>{order.paymentLabel}</strong>
          {order.paymentInstructions && (
            <p style={{ whiteSpace: 'pre-line' }}>{order.paymentInstructions}</p>
          )}
        </div>
      )}
      {(order.paymentStatus === 'PAID' || order.paymentStatus === 'REFUNDED') && (
        <div className="store-note">
          <strong>
            {order.paymentStatus === 'REFUNDED'
              ? 'Refunded'
              : order.paymentMethod === 'STRIPE'
                ? 'Paid by card'
                : 'Paid'}
          </strong>
          {order.testMode && <p>Test mode: no real money moved.</p>}
        </div>
      )}
    </div>
  );
}
