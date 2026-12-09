import { describe, expect, it } from 'vitest';
import { businessCountry, moneyLine, siteCurrency } from './site-money';

const project = (country?: string, address?: string) => ({
  intakeAnswers: country ? { country } : {},
  siteSettings: address ? { address: { country: address } } : {},
});
const none = new Map<string, string>();
const settings = (currency: string) =>
  new Map([
    ['app/settings.json', JSON.stringify({ version: 1, currency, timezone: 'Europe/London' })],
  ]);

describe("the site's money", () => {
  it('where the business is: the message, the address, then the owner', () => {
    expect(businessCountry(project('IN', 'GB'), 'Asia/Karachi')).toBe('IN');
    expect(businessCountry(project(undefined, 'GB'), 'Asia/Karachi')).toBe('GB');
    expect(businessCountry(project(), 'Asia/Karachi')).toBe('PK');
    expect(businessCountry(project(), 'UTC')).toBeNull();
  });

  it("tells the model the owner's currency in one line", () => {
    expect(moneyLine(none, project(), 'Asia/Karachi')).toBe(
      'Money: PKR (Pakistan). Every price and amount is in it unless the owner asks for another currency.',
    );
    // The site's own setting wins (the owner asked for pounds, or the store was set up so).
    expect(moneyLine(settings('GBP'), project(), 'Asia/Karachi')).toBe(
      'Money: GBP. Every price and amount is in it unless the owner asks for another currency.',
    );
    expect(moneyLine(none, project(), 'UTC')).toBeNull();
    expect(siteCurrency(none, null)).toBe('USD');
    expect(siteCurrency(none, 'PK')).toBe('PKR');
  });
});
