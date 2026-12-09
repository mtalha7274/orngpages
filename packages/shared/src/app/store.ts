import { z } from 'zod';
import { RETIRED_CAPABILITIES } from './capabilities';

/**
 * DYNAMIC-SITES-PLAN §19.1, DY3: the store. Settings the owner edits in the dashboard (stored in
 * `projects.storeSettings`, not in files), the cart math the server and the checkout share, and the order API types.
 * Money is always whole cents of the site's currency.
 */

export const FULFILMENTS = ['PICKUP', 'DELIVERY', 'SHIPPING'] as const;
export type Fulfilment = (typeof FULFILMENTS)[number];

export const ORDER_STATUSES = ['NEW', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'PAID', 'REFUNDED', 'EXPIRED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** STORE-RETURN-PLAN SR0.1 (2026-10-23): every paid plan has the store. OFFER-PLAN OF1.10 (2026-10-31): Free (null)
 * too, with its one live project. */
export const STORE_PLANS = ['starter', 'pro', 'business', 'custom'] as const;

export function storeIncluded(plan: string | null): boolean {
  return plan === null || (STORE_PLANS as readonly string[]).includes(plan);
}

/** STORE-REMOVAL-PLAN SX1: whether a store takes orders now. Never while the store is retired, whatever the plan:
 * checkout turns into the order request form (SR4.1's paused path). */
export function storeOrdering(plan: string | null): boolean {
  return !RETIRED_CAPABILITIES.includes('store') && storeIncluded(plan);
}

/** SR0.3: live orders a calendar month for the whole account, all its projects together. Past it, checkout takes
 * orders as requests into Leads until the month ends, and our team is told. Custom: as agreed, this by default. */
export const ORDERS_CEILING: Record<string, number> = {
  free: 100,
  starter: 2_000,
  pro: 5_000,
  business: 10_000,
  custom: 10_000,
};

export function ordersCeiling(plan: string | null): number {
  return ORDERS_CEILING[plan ?? 'free'] ?? ORDERS_CEILING.starter!;
}

/** SR0.2: the owner gets one email per order up to this many a day for the account; the rest come in one summary
 * email the next morning. The bell and push stay one per order. */
export const ORDER_EMAILS_PER_DAY = 10;

/** PROTOTYPE-QUALITY-PLAN PQ0.3: a new shop looks like a real store from the first look. BUILDER-ENHANCEMENTS EN15.D3
 * (2026-11-09): 8 to 12 sample products in 2 or 3 categories (it was 20 in 4, which cost output and calls). Fewer than
 * the minimums keeps the first build from being finished (the store contract, PQ1.1). */
export const STORE_SAMPLE_CATEGORIES = 3;
export const STORE_SAMPLES_PER_CATEGORY = 4;
export const STORE_MIN_PRODUCTS = 8;
export const STORE_MIN_CATEGORIES = 2;
/** PQ1.7: things the owner confirms first (a custom cake for a date) are ordered on their own page, not in the shop. */
export const CUSTOM_ORDERS_PATH = '/custom-orders';

/** PQ0.5: where Stripe takes payments for a business (its supported countries, 2026). Elsewhere (Pakistan, India,
 * Bangladesh, Nigeria, Egypt…) the store runs on cash, bank transfer and the owner's own method. */
export const STRIPE_COUNTRIES = [
  'US',
  'CA',
  'MX',
  'BR',
  'GB',
  'IE',
  'FR',
  'DE',
  'ES',
  'IT',
  'NL',
  'BE',
  'LU',
  'AT',
  'CH',
  'LI',
  'PT',
  'DK',
  'SE',
  'NO',
  'FI',
  'PL',
  'CZ',
  'SK',
  'SI',
  'HR',
  'HU',
  'RO',
  'BG',
  'GR',
  'CY',
  'MT',
  'EE',
  'LV',
  'LT',
  'GI',
  'AU',
  'NZ',
  'JP',
  'SG',
  'HK',
  'MY',
  'TH',
  'AE',
] as const;

/** Null when the country isn't known. */
export function stripeAvailable(country: string | null | undefined): boolean | null {
  return country ? (STRIPE_COUNTRIES as readonly string[]).includes(country.toUpperCase()) : null;
}

const PAYMENT_WORDS_RE =
  /\b(?:cash|cod|bank transfers?|stripe|(?:credit|debit) cards?|card payments?|pay(?:ing)? (?:by|with) cards?|paypal|jazz ?cash|easy ?paisa|zelle|venmo|upi|no (?:online |card )?payments?|invoice)\b/i;

/** PQ0.5: the owner already said how buyers pay ("cash on delivery", "JazzCash", "card payments"), so the planner
 * doesn't ask. "Greeting cards" is a product, not a way to pay. */
export function namesPayment(text: string): boolean {
  return PAYMENT_WORDS_RE.test(text);
}

/** "Pakistan" for "PK"; the code itself when the name isn't known. */
export function countryName(country: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(country.toUpperCase()) ?? country;
  } catch {
    return country;
  }
}

/** PQ1.4: how a later turn fills a shop it just added (a first build's shop is filled by code, EN11). */
export const STORE_FILL_STEP = `Fill the shop so it looks like a real store at first sight: ${STORE_MIN_PRODUCTS} to ${STORE_SAMPLE_CATEGORIES * STORE_SAMPLES_PER_CATEGORY} sample products in ${STORE_MIN_CATEGORIES} or ${STORE_SAMPLE_CATEGORIES} categories that suit the business. Products the owner named come first; samples fill the rest. Add the categories with one add_records call on "categories", then one add_records call per category with its products and sample: true. Each product gets a name, a typical local price in the store's currency (money is minor units: 3500 rupees is 350000), a two-sentence description and its own photo from one search_stock_photos call with count 24.`;

/** PQ1.4: how a store's pages are built, in one place: the build notes, the first build's prompt and `add_feature`'s
 * reply all read it. EN15.D2/EN16: a new store's home page is the shop itself, with no landing page or form. */
export const STORE_BUILD_STEPS = [
  `The shop page (src/pages/Shop.tsx) shows every active product from useQuery('products') in one grid of ProductCard, 2 a row on phones and 3 or 4 on desktop, inside <ShopSearch products={products} categories={categories}>: it gives buyers search and the category links at the top, so never build your own. Never hide a product (no filtering by photo or anything else); fix the product instead. Nothing else goes on the shop page: no forms.`,
  `Every ProductCard links its photo, name and price to the product page and has <AddToCart product={product} /> under that link, never inside it: one tap adds the product, and a product with options gets a small picker in the card.`,
  `A new store's home page is the shop itself (src/pages/Home.tsx renders the Shop page): keep it that way, with no hero, story or contact section in front of the products. A site that had its own home page before the store keeps it, with a featured products row and a main button to /shop.`,
  `Keep <CartButton /> in the header's data-header-actions group: buyers open their cart from it on every page. When you change the header, keep it.`,
  `Only when the owner asked for things they confirm first (a custom cake for a date, a quote, made to measure): those are never products but their own page at ${CUSTOM_ORDERS_PATH} (add_page, in the menu) with a <LeadForm formKey="order" submitLabel="Send order request" message="required"> and a messageLabel and messagePlaceholder naming what to write, linked from the shop with a small card. Never save those requests to a database table.`,
  `Style the shop, product, cart, checkout and order pages like the rest of the site.`,
] as const;

export const MAX_CART_LINES = 50;
export const MAX_LINE_QUANTITY = 99;
/** Q16: a pay-later order on a custom domain waits this long for the buyer's email confirmation. */
export const CONFIRM_HOURS = 24;

const cents = z.int().min(0).max(100_000_000);
const text = (max: number) => z.string().trim().max(max);

/** STORE-RETURN-PLAN SR8: how buyers pay without a card. Bank transfer and the owner's own method show at checkout only
 * once their details are filled in, so a buyer never sees an empty option. */
const StorePaymentsSchema = z.object({
  /** Cash on delivery, or on pickup: the label follows the fulfilments offered. */
  cash: z.object({ enabled: z.boolean(), note: text(500) }),
  /** Account name, bank and number or IBAN; the buyer uses their order number as the reference. */
  bankTransfer: z.object({ enabled: z.boolean(), details: text(1000) }),
  /** A named method with the owner's instructions: JazzCash, Easypaisa, Zelle, Venmo. */
  own: z.object({ enabled: z.boolean(), name: text(60), instructions: text(1000) }),
});
export type StorePayments = z.infer<typeof StorePaymentsSchema>;

const StoreSettingsObject = z.object({
  /** false: "Ordering is paused" on the site; everything else stays. */
  open: z.boolean(),
  pickup: z.object({ enabled: z.boolean(), address: text(300), instructions: text(500) }),
  delivery: z.object({
    enabled: z.boolean(),
    fee: cents,
    /** Free at or above this subtotal; null: never free. */
    freeOver: cents.nullable(),
    area: text(300),
  }),
  shipping: z.object({ enabled: z.boolean(), fee: cents, freeOver: cents.nullable() }),
  tax: z.object({
    mode: z.enum(['none', 'included', 'added']),
    /** Percent, e.g. 8.25. Only used when `added`. */
    rate: z.number().min(0).max(30),
  }),
  payments: StorePaymentsSchema,
  /** DY4.5: card payments through the owner's own Stripe; works only once Stripe is connected (`CardStatus`). */
  card: z.object({ enabled: z.boolean() }).default({ enabled: false }),
  /** A short note added to order emails. */
  emailNote: text(500),
});

/** SR8: settings saved before it had one `payLater` line; it becomes the owner's own method, named "Pay later", so
 * those stores keep offering exactly what they did. */
function upgradeStoreSettings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || (raw as { payments?: unknown }).payments != null) {
    return raw;
  }
  const {
    payLater,
    payments: _none,
    ...rest
  } = raw as {
    payLater?: { enabled?: boolean; instructions?: string };
    payments?: unknown;
  } & Record<string, unknown>;
  return {
    ...rest,
    payments: {
      cash: { enabled: false, note: '' },
      bankTransfer: { enabled: false, details: '' },
      own: {
        enabled: payLater?.enabled ?? true,
        name: 'Pay later',
        instructions: payLater?.instructions ?? '',
      },
    },
  };
}

export const StoreSettingsSchema = z.preprocess(upgradeStoreSettings, StoreSettingsObject);
export type StoreSettings = z.infer<typeof StoreSettingsObject>;

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  open: true,
  pickup: { enabled: true, address: '', instructions: '' },
  delivery: { enabled: false, fee: 0, freeOver: null, area: '' },
  shipping: { enabled: false, fee: 0, freeOver: null },
  tax: { mode: 'none', rate: 0 },
  // SR0.8: cash on delivery and bank transfer unless the owner says otherwise (bank transfer shows once its details are in).
  payments: {
    cash: { enabled: true, note: '' },
    bankTransfer: { enabled: true, details: '' },
    own: { enabled: false, name: '', instructions: '' },
  },
  card: { enabled: false },
  emailNote: '',
};

/** SR8: what the buyer picks at checkout. */
export const PAYMENT_CHOICES = ['CASH', 'BANK_TRANSFER', 'OWN', 'CARD'] as const;
export type PaymentChoice = (typeof PAYMENT_CHOICES)[number];

/** How an order was paid, as stored: the SR8 choices, plus `PAY_LATER` (orders from before SR8) and `STRIPE` (card). */
export const ORDER_PAYMENT_METHODS = [
  'CASH',
  'BANK_TRANSFER',
  'OWN',
  'PAY_LATER',
  'STRIPE',
] as const;
export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number];

export function orderPaymentMethod(choice: PaymentChoice): OrderPaymentMethod {
  return choice === 'CARD' ? 'STRIPE' : choice;
}

/** How buyers may pay, given the settings and whether Stripe is connected and its webhook works. Bank transfer and
 * the owner's own method need their details first. */
export function paymentChoices(settings: StoreSettings, cardReady: boolean): PaymentChoice[] {
  const { cash, bankTransfer, own } = settings.payments;
  return [
    ...(settings.card.enabled && cardReady ? (['CARD'] as const) : []),
    ...(cash.enabled ? (['CASH'] as const) : []),
    ...(bankTransfer.enabled && bankTransfer.details.trim() ? (['BANK_TRANSFER'] as const) : []),
    ...(own.enabled && own.name.trim() ? (['OWN'] as const) : []),
  ];
}

/** "Cash on delivery", "Pay on pickup" or both, by the fulfilments the store offers. */
function cashLabel(settings: StoreSettings): string {
  const pickup = settings.pickup.enabled;
  const delivered = settings.delivery.enabled || settings.shipping.enabled;
  return pickup && !delivered
    ? 'Pay on pickup'
    : delivered && !pickup
      ? 'Cash on delivery'
      : 'Cash on delivery or pickup';
}

/** The buyer-facing name of a way to pay. */
export function paymentLabel(
  method: PaymentChoice | OrderPaymentMethod,
  settings: StoreSettings,
): string {
  switch (method) {
    case 'CARD':
    case 'STRIPE':
      return 'Card';
    case 'CASH':
      return cashLabel(settings);
    case 'BANK_TRANSFER':
      return 'Bank transfer';
    default:
      // OWN, and PAY_LATER (orders from before SR8, read as the own method).
      return settings.payments.own.name.trim() || 'Pay later';
  }
}

/** What the buyer is told to do for a way to pay (checkout, order page, emails); empty for a card. A bank transfer
 * names the order as its reference once there is one. */
export function paymentInstructions(
  method: PaymentChoice | OrderPaymentMethod,
  settings: StoreSettings,
  orderNumber?: number,
): string {
  const { cash, bankTransfer, own } = settings.payments;
  switch (method) {
    case 'CARD':
    case 'STRIPE':
      return '';
    case 'CASH':
      return cash.note.trim();
    case 'BANK_TRANSFER':
      return [
        bankTransfer.details.trim(),
        orderNumber === undefined
          ? 'Use your order number as the payment reference.'
          : `Use your order number, ${orderNumber}, as the payment reference.`,
      ].join('\n\n');
    default:
      return own.instructions.trim();
  }
}

/** The ways to pay as the checkout shows them, in order. */
export interface PaymentOption {
  choice: PaymentChoice;
  label: string;
  instructions: string;
}

export function paymentOptions(settings: StoreSettings, cardReady: boolean): PaymentOption[] {
  return paymentChoices(settings, cardReady).map((choice) => ({
    choice,
    label: paymentLabel(choice, settings),
    instructions: paymentInstructions(choice, settings),
  }));
}

export function enabledFulfilments(settings: StoreSettings): Fulfilment[] {
  return [
    ...(settings.pickup.enabled ? (['PICKUP'] as const) : []),
    ...(settings.delivery.enabled ? (['DELIVERY'] as const) : []),
    ...(settings.shipping.enabled ? (['SHIPPING'] as const) : []),
  ];
}

export const FULFILMENT_LABELS: Record<Fulfilment, string> = {
  PICKUP: 'Pickup',
  DELIVERY: 'Local delivery',
  SHIPPING: 'Shipping',
};

// --- Cart math (server and checkout) ---------------------------------------------------------------------------

/** What the server knows about a line's item: from records, never from the browser. */
export interface PricedItem {
  productId: string;
  variantId: string | null;
  name: string;
  /** "Size M, Blue". */
  optionsLabel: string;
  unitPrice: number;
  /** null: not tracked (unlimited). */
  stock: number | null;
  /** false: no longer for sale (hidden, removed, or its variant is off). */
  available: boolean;
}

export type LineProblem = { kind: 'unavailable' } | { kind: 'insufficient'; available: number };

export interface QuoteLine {
  productId: string;
  variantId: string | null;
  name: string;
  optionsLabel: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  problem: LineProblem | null;
}

export interface Quote {
  currency: string;
  lines: QuoteLine[];
  subtotal: number;
  fee: number;
  tax: number;
  total: number;
  /** "included": prices already include tax (shown as such). */
  taxMode: StoreSettings['tax']['mode'];
  fulfilment: Fulfilment;
  fulfilments: Fulfilment[];
  /** Every line can be ordered as it is, and the store is open. */
  ok: boolean;
  open: boolean;
}

export function fulfilmentFee(
  settings: StoreSettings,
  fulfilment: Fulfilment,
  subtotal: number,
): number {
  const option =
    fulfilment === 'DELIVERY'
      ? settings.delivery
      : fulfilment === 'SHIPPING'
        ? settings.shipping
        : null;
  if (!option) {
    return 0;
  }
  return option.freeOver !== null && subtotal >= option.freeOver ? 0 : option.fee;
}

/**
 * The order's numbers, from items the server looked up. Lines that can't be ordered keep their place with a problem
 * and count for nothing. Tax "added" is a percentage of the subtotal, rounded to the cent; fees aren't taxed.
 */
export function priceCart(
  requested: { item: PricedItem; quantity: number }[],
  settings: StoreSettings,
  fulfilment: Fulfilment,
  currency: string,
): Quote {
  const lines: QuoteLine[] = requested.map(({ item, quantity }) => {
    const problem: LineProblem | null = !item.available
      ? { kind: 'unavailable' }
      : item.stock !== null && item.stock < quantity
        ? item.stock <= 0
          ? { kind: 'unavailable' }
          : { kind: 'insufficient', available: item.stock }
        : null;
    return {
      productId: item.productId,
      variantId: item.variantId,
      name: item.name,
      optionsLabel: item.optionsLabel,
      unitPrice: item.unitPrice,
      quantity,
      lineTotal: problem ? 0 : item.unitPrice * quantity,
      problem,
    };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const fee = subtotal > 0 ? fulfilmentFee(settings, fulfilment, subtotal) : 0;
  const tax = settings.tax.mode === 'added' ? Math.round((subtotal * settings.tax.rate) / 100) : 0;
  const fulfilments = enabledFulfilments(settings);
  return {
    currency,
    lines,
    subtotal,
    fee,
    tax,
    total: subtotal + fee + tax,
    taxMode: settings.tax.mode,
    fulfilment,
    fulfilments,
    ok:
      settings.open &&
      lines.length > 0 &&
      lines.every((line) => line.problem === null) &&
      fulfilments.includes(fulfilment),
    open: settings.open,
  };
}

/** "Size: M, Colour: Blue" → "M, Blue" for a line. */
export function optionsLabel(options: Record<string, string> | null | undefined): string {
  return options ? Object.values(options).join(', ') : '';
}

// --- The public store API ---------------------------------------------------------------------------------------

const uuid = z.uuid();

export const CartLineSchema = z.object({
  productId: uuid,
  variantId: uuid.nullable().optional(),
  quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
});
export type CartLine = z.infer<typeof CartLineSchema>;

export const QuoteRequestSchema = z.object({
  lines: z.array(CartLineSchema).min(1).max(MAX_CART_LINES),
  fulfilment: z.enum(FULFILMENTS).optional(),
});
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>;

export const AddressSchema = z.object({
  line1: text(200).min(1),
  line2: text(200).optional(),
  city: text(100).min(1),
  region: text(100).optional(),
  postalCode: text(20).min(1),
  country: text(2).optional(),
});
export type Address = z.infer<typeof AddressSchema>;

export const PlaceOrderRequestSchema = z.object({
  lines: z.array(CartLineSchema).min(1).max(MAX_CART_LINES),
  fulfilment: z.enum(FULFILMENTS),
  customer: z.object({
    name: text(120).min(1),
    email: z.email().max(254),
    phone: text(30).optional(),
  }),
  address: AddressSchema.optional(),
  note: text(1000).optional(),
  /** DY4.5 / SR8: how the buyer pays. Missing, or `PAY_LATER` from a checkout built before SR8: the store's first way
   * to pay that isn't a card. */
  payment: z.enum([...PAYMENT_CHOICES, 'PAY_LATER']).optional(),
  /** The total the buyer saw; a different server total asks them to review (prices changed). */
  expectedTotal: z.int().min(0),
  /** Spam traps: a hidden field bots fill, and when the form was opened. */
  website: z.string().max(200).optional(),
  startedAt: z.int().optional(),
  turnstileToken: z.string().max(2048).optional(),
});
export type PlaceOrderRequest = z.infer<typeof PlaceOrderRequestSchema>;

export type PlaceOrderResponse =
  | { status: 'placed'; number: number; orderUrl: string }
  /** Custom domains (Q16): the buyer confirms by email before anything is reserved. */
  | { status: 'confirm_email'; email: string; orderId: string }
  /** DY4.5: card: go to the owner's Stripe Checkout (stock is held for `CARD_RESERVE_MINUTES`). */
  | { status: 'redirect'; url: string };

/** DY4.5: a card order holds its stock this long; Stripe's Checkout Session expires a little before. */
export const CARD_RESERVE_MINUTES = 35;

/** `GET /_api/v1/store`: what the cart and checkout show before a quote. Never secrets, never other buyers. */
export interface StoreInfo {
  open: boolean;
  currency: string;
  fulfilments: Fulfilment[];
  pickup: { address: string; instructions: string } | null;
  delivery: { fee: number; freeOver: number | null; area: string } | null;
  shipping: { fee: number; freeOver: number | null } | null;
  taxMode: StoreSettings['tax']['mode'];
  taxRate: number;
  /** DY4.5 / SR8: how the buyer may pay, with what to do for each; `testMode`: the owner connected a Stripe test key
   * (checkout says so). */
  payments: PaymentOption[];
  testMode: boolean;
  /** Set on platform hosts only (O32: Turnstile can't run on a custom domain). */
  turnstileSiteKey: string | null;
  /** STORE-RETURN-PLAN SR4.1: the published site's order request form, offered at checkout instead of a dead end when
   * ordering is paused (the cart goes in the message). Null without one, and in the preview (forms send nothing there). */
  requestForm?: { formKey: string; phone: 'required' | 'optional' | 'hidden' } | null;
}

export const STORE_ERROR_CODES = [
  'VALIDATION_FAILED',
  /** The store is paused, the plan doesn't include it, or the fulfilment isn't offered. */
  'NOT_AVAILABLE',
  /** The server's total differs from `expectedTotal`: the buyer reviews the new quote. */
  'PRICE_CHANGED',
  /** A line can't be filled (sold out, not enough left, removed): the buyer reviews the new quote. */
  'OUT_OF_STOCK',
  'VERIFICATION_FAILED',
  'RATE_LIMITED',
  'NOT_FOUND',
  /** The confirmation link is older than `CONFIRM_HOURS`. */
  'EXPIRED',
  /** DY4.5: the owner's Stripe couldn't start a payment; nothing was ordered. */
  'PAYMENT_UNAVAILABLE',
] as const;
export type StoreErrorCode = (typeof STORE_ERROR_CODES)[number];

/** The body of every failed store call. */
export interface StoreErrorBody {
  error: { code: StoreErrorCode; message: string; details?: { quote?: Quote } };
}

/** The buyer's order page data (`/order?o=…&t=…`). */
export interface PublicOrder {
  number: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: OrderPaymentMethod;
  /** SR8: "Bank transfer", "Cash on delivery", the owner's own method's name. */
  paymentLabel: string;
  /** DY4.5: a card order not paid yet (the buyer can go back to Stripe while its stock is held). */
  awaitingPayment: boolean;
  /** Waiting for the buyer's email confirmation. */
  awaitingConfirmation: boolean;
  /** Not confirmed in time (`CONFIRM_HOURS`): nothing was ordered. */
  expired: boolean;
  /** Cancelled because something sold out before the buyer confirmed. */
  soldOut: boolean;
  /** The owner's message when they cancelled. */
  cancelMessage: string | null;
  createdAt: string;
  currency: string;
  lines: {
    name: string;
    optionsLabel: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }[];
  subtotal: number;
  fee: number;
  tax: number;
  taxMode: StoreSettings['tax']['mode'];
  total: number;
  fulfilment: Fulfilment;
  /** The order was paid with a Stripe test key. */
  testMode: boolean;
  customerName: string;
  address: Address | null;
  pickup: { address: string; instructions: string } | null;
  paymentInstructions: string;
}

// --- The owner's side (`/api/v1/projects/:projectId/app/store/…`) ------------------------------------------------

/** What the owner can move an order to. */
export const OrderStatusUpdateSchema = z.object({
  status: z.enum(['READY', 'COMPLETED', 'CANCELLED']),
  /** Cancelling: an optional message to the buyer. */
  message: text(500).optional(),
});
export type OrderStatusUpdate = z.infer<typeof OrderStatusUpdateSchema>;

/** Which orders a status may move to (New → Ready → Completed, or Cancel before Completed). */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['READY', 'COMPLETED', 'CANCELLED'],
  READY: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export interface OwnerOrderSummary {
  id: string;
  number: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  total: number;
  currency: string;
  fulfilment: Fulfilment;
  itemCount: number;
  createdAt: string;
}

export interface OwnerOrder extends OwnerOrderSummary {
  paymentMethod: OrderPaymentMethod;
  paymentLabel: string;
  /** Paid with a Stripe test key: no real money moved. */
  testMode: boolean;
  customerEmail: string;
  customerPhone: string | null;
  address: Address | null;
  note: string | null;
  subtotal: number;
  fee: number;
  tax: number;
  taxMode: StoreSettings['tax']['mode'];
  lines: {
    name: string;
    optionsLabel: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }[];
  /** The owner's message when they cancelled. */
  cancelMessage: string | null;
  readyAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
}

export interface OrdersPage {
  items: OwnerOrderSummary[];
  /** Total matching the current status and search, before pagination. */
  total?: number;
  /** Orders per status (confirmed ones only), for the filters and the sidebar badge. */
  counts: Record<OrderStatus, number>;
  nextCursor: string | null;
}

/** Problems that stop buyers from ordering, for Next steps and the publish result (DY3.12). */
export type StoreReadinessIssue =
  | 'no_products'
  | 'no_fulfilment'
  | 'no_checkout_page'
  | 'no_policy_page'
  | 'policy_placeholders'
  | 'pickup_address_missing'
  | 'paused'
  | 'no_payment'
  | 'bank_details_missing'
  | 'card_webhook_missing'
  | 'orders_ceiling'
  | 'plan';

export const STORE_READINESS_TEXT: Record<StoreReadinessIssue, string> = {
  no_products: 'Add at least one product with a price.',
  no_fulfilment: 'Choose pickup, local delivery or shipping.',
  no_checkout_page: 'The site has no checkout page.',
  no_policy_page: 'Add your returns and shipping policy.',
  policy_placeholders: 'Fill in the marked details on your store policies page.',
  pickup_address_missing: 'Add the pickup address.',
  paused: 'Ordering is paused.',
  no_payment: 'Turn on a way to pay: cash, bank transfer, your own method or cards.',
  bank_details_missing: 'Add your bank details so buyers can pay by bank transfer.',
  card_webhook_missing:
    "Card payments are on but Stripe can't tell us about payments yet: add the webhook.",
  orders_ceiling:
    "Your store reached this month's orders limit. New orders come in as requests in Leads until the 1st.",
  plan: 'Choose a plan to take orders on your live site.',
};

/** `GET …/app/store`: the store's settings and state for Settings → Store, Orders and Home. */
export interface StoreOverview {
  hasStore: boolean;
  settings: StoreSettings;
  currency: string;
  timezone: string;
  /** The owner has a plan, and every plan includes the store (SR0.1): false pauses ordering until they choose one. */
  planIncludesStore: boolean;
  readiness: StoreReadinessIssue[];
  newOrders: number;
  /** This week (Monday to now, the site's timezone): orders and their total, cancelled ones left out. */
  week: { orders: number; sales: number };
  card: CardStatus;
}

// --- Card payments: the owner's Stripe (DY4) ----------------------------------------------------------------------

/**
 * What the owner (and the AI: `connected` only) may know about the site's Stripe connection. Never the key: `keyHint`
 * is its prefix and last four characters.
 */
export interface CardStatus {
  /** The server can store keys (its master key is set). */
  available: boolean;
  /** STORE-LEGAL-REVIEW §3: owners can connect through our Stripe App ("Connect Stripe"); the key form is the
   * fallback. False: only the key form. */
  appAvailable: boolean;
  connected: boolean;
  /** How it's connected: our Stripe App, or a restricted key the owner pasted. */
  method: 'app' | 'key' | null;
  keyHint: string | null;
  /** A test key: card payments work, but no real money moves; checkout says "Test mode". */
  testMode: boolean;
  accountName: string | null;
  accountId: string | null;
  /** `auto`: we created the webhook in their Stripe; `manual`: they added it and pasted its signing secret. */
  webhook: 'auto' | 'manual' | 'missing';
  /** Where Stripe sends payment events (for adding the webhook by hand). */
  webhookUrl: string | null;
  connectedAt: string | null;
}

export const STRIPE_KEY_RE = /^rk_(live|test)_[A-Za-z0-9]{10,247}$/;
export const STRIPE_WEBHOOK_SECRET_RE = /^whsec_[A-Za-z0-9+/=]{10,200}$/;

export const ConnectStripeSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(STRIPE_KEY_RE, 'Paste a Stripe restricted key (rk_live_… or rk_test_…).'),
});
export type ConnectStripe = z.infer<typeof ConnectStripeSchema>;

export const StripeWebhookSecretSchema = z.object({
  secret: z.string().trim().regex(STRIPE_WEBHOOK_SECRET_RE, 'Paste the signing secret (whsec_…).'),
});
export type StripeWebhookSecret = z.infer<typeof StripeWebhookSecretSchema>;

/** The Stripe events the webhook listens for. */
export const STRIPE_WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.expired',
  'charge.refunded',
] as const;

/** `PUT …/app/store/settings`. Currency and timezone live in `app/settings.json`; changing them saves a new version. */
export const StoreSettingsUpdateSchema = z.object({
  settings: StoreSettingsSchema,
  currency: z.string().length(3).optional(),
  timezone: z.string().min(1).max(64).optional(),
});
export type StoreSettingsUpdate = z.infer<typeof StoreSettingsUpdateSchema>;
