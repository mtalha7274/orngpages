/**
 * PROTOTYPE-QUALITY-PLAN PQ1.5: money in minor units (cents) as buyers read it, with the local symbol ("Rs 3,500",
 * "£12.50"). The same as `formatMoney` in `@repo/shared/app` (`money.test.ts` keeps them equal): the kit has its own
 * copy because the store islands bundle carries no zod.
 */
const WHOLE_UNIT_CURRENCIES = new Set(['PKR', 'INR', 'BDT', 'LKR', 'NGN', 'KES', 'EGP']);

/** The page's money: the site's currency (its `app/settings.json`, else the business's country's) and language. */
let pageMoney = { currency: 'USD', locale: 'en-US' };

/** Set by the app runtime and the page renderer from the page's config, before anything renders. */
export function setPageMoney(currency: string | undefined, locale: string | undefined): void {
  pageMoney = { currency: currency || 'USD', locale: locale || 'en-US' };
}

/**
 * `formatMoney(1800)` is "$18.00" on a US site and "Rs 18" on a Pakistani one: an amount in minor units in the site's
 * currency, unless another is named.
 */
export function formatMoney(
  minor: number,
  currency: string = pageMoney.currency,
  locale: string = pageMoney.locale,
): string {
  const whole = WHOLE_UNIT_CURRENCIES.has(currency) && minor % 100 === 0;
  const options: Intl.NumberFormatOptions = {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    // Amounts are always hundredths. Newer ICU data gives some of these currencies no decimals by default, which
    // would round "Rs 3,500.50" to "Rs 3,501", so say how many.
    ...(WHOLE_UNIT_CURRENCIES.has(currency)
      ? { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }
      : {}),
  };
  let format: Intl.NumberFormat;
  try {
    format = new Intl.NumberFormat(locale || 'en-US', options);
  } catch {
    format = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  }
  return format.format(minor / 100);
}

/**
 * `total` (minor units) shared `count` ways in whole minor units that add up to exactly `total`: the leftover pennies
 * go one each to the first shares. £100 three ways is [3334, 3333, 3333], so nobody is left owing £0.01.
 */
export function splitAmount(total: number, count: number): number[] {
  const parts = Math.floor(count);
  if (!Number.isFinite(total) || !Number.isFinite(count) || parts < 1) return [];
  const whole = Math.round(total);
  const share = Math.trunc(whole / parts);
  const left = whole - share * parts;
  return Array.from(
    { length: parts },
    (_, i) => share + (i < Math.abs(left) ? Math.sign(left) : 0),
  );
}
