import { DEFAULT_STORE_SETTINGS } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { storePatchFromDetails } from './store-core';

const fields = (...keys: string[]) => keys.map((key) => ({ key }));

describe("a details form fills in the store's settings by code (PROTOTYPE-QUALITY-PLAN PQ1.9)", () => {
  it('bank details turn bank transfer on, and the address becomes the pickup address', () => {
    const patch = storePatchFromDetails(
      fields('email', 'address', 'bankDetails'),
      { email: 'contact@cakebakery.com', address: 'xyz, 123', bankDetails: ' UBL 1234567890 ' },
      DEFAULT_STORE_SETTINGS,
    );
    expect(patch?.settings.payments.bankTransfer).toEqual({
      enabled: true,
      details: 'UBL 1234567890',
    });
    expect(patch?.settings.pickup.address).toBe('xyz, 123');
    expect(patch?.saved).toEqual(['bank transfer details', 'pickup address']);
  });

  it('reads a structured address, and never overwrites a pickup address with the business one', () => {
    const address = {
      line1: '12 Mall Road',
      city: 'Lahore',
      region: 'Punjab',
      postalCode: '54000',
    };
    expect(
      storePatchFromDetails(fields('address'), { address }, DEFAULT_STORE_SETTINGS)?.settings.pickup
        .address,
    ).toBe('12 Mall Road, Lahore, Punjab, 54000');
    const withPickup = {
      ...DEFAULT_STORE_SETTINGS,
      pickup: { ...DEFAULT_STORE_SETTINGS.pickup, address: 'The shop on Main St' },
    };
    expect(storePatchFromDetails(fields('address'), { address }, withPickup)).toBeNull();
  });

  it('a form with nothing for the store changes nothing', () => {
    expect(
      storePatchFromDetails(fields('phone'), { phone: '+92 300 1234567' }, DEFAULT_STORE_SETTINGS),
    ).toBeNull();
    expect(
      storePatchFromDetails(fields('bankDetails'), { bankDetails: '  ' }, DEFAULT_STORE_SETTINGS),
    ).toBeNull();
  });
});
