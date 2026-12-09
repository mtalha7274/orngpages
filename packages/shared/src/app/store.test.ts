import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STORE_SETTINGS,
  ordersCeiling,
  paymentChoices,
  paymentInstructions,
  paymentLabel,
  paymentOptions,
  namesPayment,
  type StoreSettings,
  StoreSettingsSchema,
  storeIncluded,
  storeOrdering,
  stripeAvailable,
  STORE_BUILD_STEPS,
  STORE_FILL_STEP,
} from './store';
import { impliedCapabilities, offeredCapabilities } from './capabilities';
import { currencyForCountry, formatMoney } from './settings';

const settings = (payments: Partial<StoreSettings['payments']>, extra?: Partial<StoreSettings>) =>
  ({
    ...DEFAULT_STORE_SETTINGS,
    ...extra,
    payments: { ...DEFAULT_STORE_SETTINGS.payments, ...payments },
  }) satisfies StoreSettings;

describe('the store on every plan (STORE-RETURN-PLAN SR0.1, SR0.3)', () => {
  it('every plan takes orders, Free included (OF1.10)', () => {
    for (const plan of ['starter', 'pro', 'business', 'custom', null]) {
      expect(storeIncluded(plan)).toBe(true);
    }
  });

  it('takes no orders on any plan while the store is retired (STORE-REMOVAL-PLAN SX1)', () => {
    for (const plan of ['starter', 'pro', 'business', 'custom', null]) {
      expect(storeOrdering(plan)).toBe(false);
    }
    // Offered nowhere, even on a project that had it on, and a products list doesn't bring it back.
    expect(offeredCapabilities(['store', 'database'])).not.toContain('store');
    expect(
      impliedCapabilities(new Map([['app/schema.json', '{"collections":{"products":{}}}']])),
    ).toEqual(['database']);
  });

  it('a monthly orders ceiling per plan', () => {
    expect(['starter', 'pro', 'business'].map(ordersCeiling)).toEqual([2_000, 5_000, 10_000]);
    expect(ordersCeiling(null)).toBe(100);
  });
});

describe('ways to pay (SR8)', () => {
  it('a new store takes cash, and bank transfer once the details are in', () => {
    expect(paymentChoices(DEFAULT_STORE_SETTINGS, false)).toEqual(['CASH']);
    const withBank = settings({ bankTransfer: { enabled: true, details: 'Meezan Bank, 0123' } });
    expect(paymentChoices(withBank, false)).toEqual(['CASH', 'BANK_TRANSFER']);
    expect(paymentChoices({ ...withBank, card: { enabled: true } }, true)).toEqual([
      'CARD',
      'CASH',
      'BANK_TRANSFER',
    ]);
    // Card on but Stripe not ready: never a failing card button.
    expect(paymentChoices({ ...withBank, card: { enabled: true } }, false)).not.toContain('CARD');
  });

  it("the owner's own method needs a name", () => {
    expect(
      paymentChoices(settings({ own: { enabled: true, name: '', instructions: 'x' } }), false),
    ).toEqual(['CASH']);
    const jazz = settings({
      own: { enabled: true, name: 'JazzCash', instructions: 'Send to 0300' },
    });
    expect(paymentOptions(jazz, false).at(-1)).toEqual({
      choice: 'OWN',
      label: 'JazzCash',
      instructions: 'Send to 0300',
    });
  });

  it('names cash by how the order is fulfilled', () => {
    expect(paymentLabel('CASH', DEFAULT_STORE_SETTINGS)).toBe('Pay on pickup');
    const delivered = settings(
      {},
      {
        pickup: { ...DEFAULT_STORE_SETTINGS.pickup, enabled: false },
        delivery: { ...DEFAULT_STORE_SETTINGS.delivery, enabled: true },
      },
    );
    expect(paymentLabel('CASH', delivered)).toBe('Cash on delivery');
    const both = settings({}, { delivery: { ...DEFAULT_STORE_SETTINGS.delivery, enabled: true } });
    expect(paymentLabel('CASH', both)).toBe('Cash on delivery or pickup');
  });

  it('a bank transfer gives the details and the order number as the reference', () => {
    const bank = settings({ bankTransfer: { enabled: true, details: 'Meezan Bank\nPK00 1234' } });
    expect(paymentInstructions('BANK_TRANSFER', bank, 42)).toBe(
      'Meezan Bank\nPK00 1234\n\nUse your order number, 42, as the payment reference.',
    );
    expect(paymentInstructions('STRIPE', bank, 42)).toBe('');
  });

  it('settings saved before SR8 keep their pay later as the own method, word for word', () => {
    const old = {
      ...DEFAULT_STORE_SETTINGS,
      payments: undefined,
      payLater: { enabled: true, instructions: 'Zelle to sam@example.com' },
    };
    const parsed = StoreSettingsSchema.parse(old);
    expect(parsed.payments).toEqual({
      cash: { enabled: false, note: '' },
      bankTransfer: { enabled: false, details: '' },
      own: { enabled: true, name: 'Pay later', instructions: 'Zelle to sam@example.com' },
    });
    expect(paymentChoices(parsed, false)).toEqual(['OWN']);
    // An old order's PAY_LATER reads the same way.
    expect(paymentLabel('PAY_LATER', parsed)).toBe('Pay later');
    expect(paymentInstructions('PAY_LATER', parsed, 7)).toBe('Zelle to sam@example.com');
  });
});

describe('selling from where the business is (PROTOTYPE-QUALITY-PLAN PQ1.5, PQ0.5)', () => {
  it('prices in the money of the country', () => {
    expect(currencyForCountry('PK')).toBe('PKR');
    expect(currencyForCountry('de')).toBe('EUR');
    expect(currencyForCountry('JP')).toBeNull();
    expect(currencyForCountry(undefined)).toBeNull();
    expect(formatMoney(350_000, 'PKR', 'en')).toBe('Rs\u00A03,500');
  });

  it('knows where Stripe takes payments', () => {
    expect(stripeAvailable('US')).toBe(true);
    expect(stripeAvailable('PK')).toBe(false);
    expect(stripeAvailable(null)).toBeNull();
  });

  it("hears a way to pay in the owner's words, not a product", () => {
    expect(namesPayment('a bakery in Lahore, cash on delivery only')).toBe(true);
    expect(namesPayment('customers pay with JazzCash')).toBe(true);
    expect(namesPayment('take card payments online')).toBe(true);
    expect(namesPayment('a shop that sells greeting cards in Leeds')).toBe(false);
    // The caterer golden run (2026-10-23): a "no" answers the question too.
    expect(namesPayment('No online payments.')).toBe(true);
    expect(namesPayment('I confirm and invoice them myself')).toBe(true);
    expect(namesPayment('a bakery in Lahore that sells cakes online')).toBe(false);
  });

  it('the store steps fill the shop and never leave it empty (PQ1.4, EN15.D3)', () => {
    expect(STORE_FILL_STEP).toContain('8 to 12 sample products in 2 or 3 categories');
    const steps = STORE_BUILD_STEPS.join(' ');
    expect(steps).toContain('<CartButton />');
    expect(steps).toContain('<AddToCart product={product} />');
    expect(steps).toContain('<ShopSearch');
    // EN15.D2: a new store's home page is the shop; custom orders only when the owner asked.
    expect(steps).toContain('home page is the shop itself');
    expect(steps).toContain('Only when the owner asked for things they confirm first');
    expect(`${STORE_FILL_STEP} ${steps}`).not.toMatch(/starts empty|don't invent products/i);
  });
});
