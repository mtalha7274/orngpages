import { describe, expect, it } from 'vitest';
import { formEncode, signStripePayload, verifyStripeSignature } from './stripe-client';

const SECRET = 'whsec_test_0123456789abcdef'; // gitleaks:allow (a made-up test value)

describe('verifyStripeSignature (DY4.6, DY4.7)', () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const now = 1_800_000_000;

  it('accepts a correctly signed, fresh event', () => {
    expect(verifyStripeSignature(body, signStripePayload(body, SECRET, now), SECRET, now)).toBe(
      'ok',
    );
  });

  it('refuses a forged signature, another secret and a changed body', () => {
    expect(verifyStripeSignature(body, `t=${now},v1=${'0'.repeat(64)}`, SECRET, now)).toBe(
      'bad_signature',
    );
    expect(
      verifyStripeSignature(body, signStripePayload(body, 'whsec_other', now), SECRET, now),
    ).toBe('bad_signature');
    expect(
      verifyStripeSignature(`${body} `, signStripePayload(body, SECRET, now), SECRET, now),
    ).toBe('bad_signature');
    expect(verifyStripeSignature(body, undefined, SECRET, now)).toBe('bad_signature');
  });

  it('refuses a replay outside the tolerance', () => {
    const old = now - 301;
    expect(verifyStripeSignature(body, signStripePayload(body, SECRET, old), SECRET, now)).toBe(
      'too_old',
    );
  });
});

describe('formEncode', () => {
  it('encodes nested objects and arrays like Stripe expects', () => {
    expect(
      formEncode({
        mode: 'payment',
        line_items: [{ quantity: 2, price_data: { currency: 'usd', unit_amount: 500 } }],
        metadata: { orderId: 'a b' },
        events: ['x', 'y'],
        skip: undefined,
      }),
    ).toEqual([
      'mode=payment',
      'line_items%5B0%5D%5Bquantity%5D=2',
      'line_items%5B0%5D%5Bprice_data%5D%5Bcurrency%5D=usd',
      'line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=500',
      'metadata%5BorderId%5D=a%20b',
      'events%5B0%5D=x',
      'events%5B1%5D=y',
    ]);
  });
});
