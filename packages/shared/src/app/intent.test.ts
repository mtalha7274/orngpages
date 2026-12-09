import { describe, expect, it } from 'vitest';
import {
  asksForStore,
  featureBuildNote,
  featureNoticeText,
  firstMessageFeatures,
  mergeFeatureIntents,
  resolveFeatures,
  scanFeatureIntents,
} from './intent';
import { projectIntent } from './requirements';

const SUPPORT = 'support@example.com';

const store = (text: string) =>
  scanFeatureIntents(text).intents.find((intent) => intent.feature === 'store')?.strength ?? null;

describe('scanFeatureIntents (APP-INTENT-PLAN AD2, §4)', () => {
  it.each([
    [
      "Can you please create a store for selling computer components. Call it 'Void Tech'",
      'explicit',
    ],
    ['Create a store selling computer parts', 'explicit'],
    ['I want customers to be able to order cakes online', 'explicit'],
    ['Restaurant site, we take online orders for pickup', 'explicit'],
    ['Bakery, people can pre-order cakes', 'explicit'],
    ['A coffee shop where people can order online', 'explicit'],
    ['Maybe sell online later', 'implied'],
    ['Set up my shop for handmade candles', 'implied'],
  ])('%s → %s', (text, expected) => {
    expect(store(text)).toBe(expected);
  });

  it.each([
    'I own a hardware store in Leeds',
    'Barber shop in Manchester, walk-ins welcome',
    'Family coffee shop and bakery',
    'Our repair shop fixes phones and laptops',
    'I sell my prints on Etsy, link to it',
    'Self-storage units in Bristol',
    'Pool cleaning service in Austin',
  ])('%s → no store', (text) => {
    expect(store(text)).toBeNull();
  });

  it('a no wins: "just show my products, no online orders"', () => {
    const scan = scanFeatureIntents('Just show my products, no online orders please');
    expect(scan.declined).toContain('store');
    expect(scan.intents.some((intent) => intent.feature === 'store')).toBe(false);
  });

  it('finds features that are not built yet', () => {
    const features = scanFeatureIntents(
      'Salon where clients can book appointments online. We sell tickets for workshops too.',
    ).intents.map((intent) => intent.feature);
    expect(features).toEqual(expect.arrayContaining(['bookings', 'tickets']));
  });
});

describe('mergeFeatureIntents and resolveFeatures (AD2, AD3)', () => {
  it('adds what the model missed as implied, never explicit', () => {
    const merged = mergeFeatureIntents([], scanFeatureIntents('Create a store selling parts'));
    expect(merged.features).toEqual([
      expect.objectContaining({ feature: 'store', strength: 'implied' }),
    ]);
    expect(merged.missed).toEqual(['store']);
  });

  it('drops a feature the owner declined', () => {
    const merged = mergeFeatureIntents(
      [{ feature: 'store', strength: 'explicit', evidence: 'my products' }],
      scanFeatureIntents('Just list my products, no online store'),
    );
    expect(merged.features).toEqual([]);
  });

  it('decides per feature from the account', () => {
    const detected = [
      { feature: 'store' as const, strength: 'explicit' as const, evidence: 'sell online' },
      { feature: 'bookings' as const, strength: 'explicit' as const, evidence: 'book online' },
    ];
    // STORE-REMOVAL-PLAN SX1: the store is retired, so a store request is the order request form on every plan.
    expect(resolveFeatures({ plan: 'pro' }, detected).map((f) => f.status)).toEqual([
      'order_form',
      'not_built',
    ]);
    for (const plan of ['starter', 'business', null]) {
      expect(resolveFeatures({ plan }, detected)[0]!.status).toBe('order_form');
    }
    const resolved = resolveFeatures({ plan: 'pro' }, detected);
    expect(featureNoticeText(resolved, SUPPORT)).toMatch(/online bookings/);
    expect(featureNoticeText(resolved, SUPPORT)).not.toMatch(/store.*switched off/i);
  });

  it('builds the store with the ways to pay, and custom orders as a request form (SR0.5, SR8)', () => {
    const [resolved] = resolveFeatures({ plan: 'starter' }, [
      { feature: 'store', strength: 'explicit', evidence: 'an online store to sell my candles' },
    ]);
    // STORE-REMOVAL-PLAN SX1: retired, so it resolves to the order request form; the store's own notes stay for a
    // project that has one in development.
    expect(resolved!.status).toBe('order_form');
    const shop = { ...resolved!, status: 'ready' as const };
    // EN11: a first build's store is set up by code; the build only styles it (EN15: code asks for bank details).
    const note = featureBuildNote([shop], true)!;
    expect(note).toContain('The store is already set up');
    expect(note).not.toContain('add_feature');
    expect(note).toContain('cash on delivery and bank transfer');
    expect(note).not.toContain('request_details');
    expect(note).toContain('<AddToCart product={product} />');
    // A later turn that adds a store sets it up and fills it itself (PQ1.4, EN15.D3).
    const later = featureBuildNote([shop], false)!;
    expect(later).toContain('add_feature with feature "store"');
    expect(later).toContain('8 to 12 sample products');
    expect(later).toContain('request_details, never a placeholder');
    expect(`${note} ${later}`).not.toContain('starts empty');
    expect(featureNoticeText([shop], SUPPORT)).toBeNull();
  });

  it('an owner who wants requests gets the order request form, with no "not built in" line (rule 4)', () => {
    const [requests] = resolveFeatures({ plan: 'pro' }, [
      {
        feature: 'store',
        strength: 'explicit',
        evidence: 'an order request form',
        requestsOnly: true,
      },
    ]);
    expect(requests!.status).toBe('order_form');
    const note = featureBuildNote([requests!], true)!;
    expect(note).toContain('order request form');
    expect(note).toContain('never call add_feature with "store"');
    const notice = featureNoticeText([requests!], SUPPORT)!;
    expect(notice).toBe('Orders come in as requests in your Leads inbox.');
    expect(`${note} ${notice}`).not.toMatch(/built in|not available|coming soon|beta/i);
  });

  it.each([
    'I just want an order request form on the menu page.',
    'Orders should come to my inbox and I confirm each order.',
    'People can request an order and I will call them back.',
    // The caterer golden run (2026-10-23).
    'Customers send an order request for their event with the date, guest count and menu, and I confirm and invoice them myself.',
  ])('reads "%s" as requests only', (text) => {
    const found = scanFeatureIntents(text).intents.find((intent) => intent.feature === 'store');
    expect(found).toMatchObject({ strength: 'explicit', requestsOnly: true });
  });

  it('"no online payments" is a store without cards, not no store (section 4b)', () => {
    const scan = scanFeatureIntents('Customers can order online, but no online payments please.');
    expect(scan.declined).toEqual([]);
    expect(scan.intents.find((intent) => intent.feature === 'store')).toMatchObject({
      strength: 'explicit',
    });
    expect(scanFeatureIntents("I don't want an online store.").declined).toEqual(['store']);
  });

  it('a later "add a shop" asks for a store; adding products to it does not', () => {
    expect(asksForStore('Add a shop to my site')).toBe(true);
    expect(asksForStore('Let customers order online')).toBe(true);
    expect(asksForStore('Add my products to the shop')).toBe(false);
  });
});

describe('first message features (fix/store-intent)', () => {
  it.each([
    'Customers can pre-order custom cakes: they pick a cake, a size and a pickup date.',
    'Customers can order online for pickup.',
    'Customers can order by phone or online.',
  ])('a store request stays explicit: %s', (text) => {
    expect(firstMessageFeatures(text)).toEqual([
      expect.objectContaining({ feature: 'store', strength: 'explicit' }),
    ]);
  });

  // Passing mentions: none may become a firm (explicit) feature or a store requirement.
  it.each([
    'Customers can order by phone at 512-555-0101.',
    'Call us to order a cake for pickup.',
    'Customers can pay by card in store.',
    'Our customers can buy gift cards in the bakery.',
    'I sell on Shopify, just link to it.',
    'We sell online on Etsy.',
    'Our pre-order list for the new album is open on Bandcamp.',
    'No online store, just show my products.',
    'We do not want online ordering.',
    "I don't need a shop, just a menu.",
    'Maybe sell online later.',
    'Our regulars love the members-only tasting nights.',
    'Members of our club meet every Tuesday.',
    'We have a loyalty program for members.',
    'Customers can book by calling us.',
    'Walk-ins only, no booking needed.',
    'We take bookings by phone.',
    'We accept donations of old furniture at our shop.',
    'Tickets available at the door.',
  ])('a passing mention stays soft: %s', (text) => {
    expect(firstMessageFeatures(text).filter((f) => f.strength === 'explicit')).toEqual([]);
    expect(projectIntent(text).requirements.flatMap((r) => r.capabilities)).not.toContain('store');
  });

  it('non-store features stay implied even when the scan is sure', () => {
    const text =
      'Salon where clients can book appointments online. Clients can log in to see their history.';
    expect(scanFeatureIntents(text).intents.map((f) => [f.feature, f.strength])).toEqual([
      ['bookings', 'explicit'],
      ['members', 'explicit'],
    ]);
    expect(firstMessageFeatures(text).map((f) => f.strength)).toEqual(['implied', 'implied']);
  });

  it('names the support address for a feature switched off on the account', () => {
    const shop = {
      feature: 'store' as const,
      strength: 'explicit' as const,
      evidence: 'sell online',
      status: 'needs_beta' as const,
    };
    expect(featureNoticeText([shop], SUPPORT)).toBe(
      "An online store is switched off for your account right now, so I built your project without it. Email support@example.com and we'll switch it on.",
    );
  });

  it('the order form is a LeadForm that reaches Leads, even when a requirement says orders are saved', () => {
    const [orders] = resolveFeatures({ plan: 'pro' }, [
      {
        feature: 'store',
        strength: 'explicit',
        evidence: 'Customers can pre-order custom cakes',
        requestsOnly: true,
      },
    ]);
    const note = featureBuildNote([orders!], true)!;
    expect(note).toContain(
      '<LeadForm formKey="order" submitLabel="Send order request" message="required">',
    );
    expect(note).toContain('messageLabel and messagePlaceholder');
    expect(note).toContain('even where a requirement says orders are saved');
    expect(note).toContain('never save orders to a database table');
    expect(note).not.toMatch(/—/);
  });

  it('a feature that is not built yet offers the fallback, without the old typo', () => {
    const [tickets] = resolveFeatures({ plan: 'pro' }, [
      { feature: 'tickets', strength: 'explicit', evidence: 'sell tickets' },
    ]);
    const notice = featureNoticeText([tickets!], SUPPORT)!;
    expect(notice).not.toContain('yet, Please');
    expect(notice).toBe(
      "I can't set up ticket sales yet. Tell me if you'd like an events page with a way to get in touch for tickets instead.",
    );
  });
});
