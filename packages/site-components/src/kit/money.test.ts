import { APP_CURRENCIES, formatMoney as sharedFormatMoney } from '@repo/shared/app';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, setPageMoney, splitAmount } from './money';

describe('prices read the way local buyers read them (PQ1.5)', () => {
  it('rupees are whole, with the local symbol', () => {
    // Intl keeps "Rs" and the amount together with a no-break space.
    expect(formatMoney(350_000, 'PKR', 'en')).toBe('Rs\u00A03,500');
    expect(formatMoney(350_050, 'PKR', 'en')).toBe('Rs\u00A03,500.50');
    expect(formatMoney(1250, 'GBP', 'en')).toBe('£12.50');
    expect(formatMoney(3500, 'USD', 'en')).toBe('$35.00');
  });

  it("the kit's copy matches the shared one for every currency", () => {
    for (const currency of APP_CURRENCIES) {
      for (const amount of [0, 99, 3500, 350_000, 123_456]) {
        expect(formatMoney(amount, currency, 'en')).toBe(sharedFormatMoney(amount, currency, 'en'));
      }
    }
  });
});

describe('splitting money (a £100 bill three ways left "Ben owes Sam £0.01")', () => {
  it('shares add up to exactly the total, the leftover pennies one each', () => {
    expect(splitAmount(10_000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitAmount(10_001, 3)).toEqual([3334, 3334, 3333]);
    expect(splitAmount(9_999, 3)).toEqual([3333, 3333, 3333]);
    expect(splitAmount(100, 1)).toEqual([100]);
    expect(splitAmount(1, 4)).toEqual([1, 0, 0, 0]);
    for (const [total, count] of [
      [10_000, 3],
      [12_345, 7],
      [1, 6],
      [999_999, 11],
    ] as const) {
      const shares = splitAmount(total, count);
      expect(shares).toHaveLength(count);
      expect(shares.reduce((sum, share) => sum + share, 0)).toBe(total);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    }
  });

  it('splits a refund (a negative total) the same way', () => {
    const shares = splitAmount(-10_000, 3);
    expect(shares).toEqual([-3334, -3333, -3333]);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(-10_000);
  });

  it('rounds a fractional total to whole minor units and refuses nobody to split with', () => {
    expect(splitAmount(100.4, 2)).toEqual([50, 50]);
    expect(splitAmount(100, 0)).toEqual([]);
    expect(splitAmount(100, -2)).toEqual([]);
    expect(splitAmount(Number.NaN, 2)).toEqual([]);
  });
});

describe("the site's currency by default", () => {
  afterEach(() => setPageMoney(undefined, undefined));

  it('formatMoney(amount) shows the currency the page was set up with', () => {
    expect(formatMoney(3500)).toBe('$35.00');
    setPageMoney('PKR', 'en');
    expect(formatMoney(350_000)).toBe('Rs 3,500');
    // A currency named outright still wins.
    expect(formatMoney(1250, 'GBP', 'en')).toBe('£12.50');
  });
});
