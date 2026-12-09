import { describe, expect, it } from 'vitest';
import { appCurrency, countryForTimeZone, currencyForCountry } from './settings';

describe("the owner's money (a Pakistani owner's app came out in pounds)", () => {
  it("reads the owner's country from their browser's time zone", () => {
    expect(countryForTimeZone('Asia/Karachi')).toBe('PK');
    expect(countryForTimeZone('America/Chicago')).toBe('US');
    expect(countryForTimeZone('Europe/London')).toBe('GB');
    expect(countryForTimeZone('Europe/Berlin')).toBe('DE');
    expect(countryForTimeZone('Asia/Calcutta')).toBe('IN');
    // A zone that doesn't say which country, or none.
    expect(countryForTimeZone('UTC')).toBeNull();
    expect(countryForTimeZone('')).toBeNull();
    expect(countryForTimeZone(undefined)).toBeNull();
  });

  it('every zone names a country we price in', () => {
    for (const zone of Intl.supportedValuesOf('timeZone')) {
      const country = countryForTimeZone(zone);
      if (country) expect(currencyForCountry(country), zone).not.toBeNull();
    }
  });

  it("the site's settings first, then where the business is, then dollars", () => {
    expect(appCurrency('{"version":1,"currency":"GBP","timezone":"Europe/London"}', 'PK')).toBe(
      'GBP',
    );
    expect(appCurrency(undefined, 'PK')).toBe('PKR');
    expect(appCurrency(undefined, 'de')).toBe('EUR');
    expect(appCurrency(undefined, null)).toBe('USD');
    expect(appCurrency(undefined, 'JP')).toBe('USD');
    // An unreadable or unknown setting says nothing.
    expect(appCurrency('{not json', 'PK')).toBe('PKR');
    expect(appCurrency('{"currency":"XYZ"}', 'IN')).toBe('INR');
  });
});
