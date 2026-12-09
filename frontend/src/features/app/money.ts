import { formatMoney as formatMinor } from '@repo/shared/app';

/** DY2.5: money fields are whole cents; owners type and read dollars. PQ1.5: shown as the site shows them. */

export function formatMoney(cents: number | null | undefined, currency = 'USD'): string {
  if (cents === null || cents === undefined) {
    return '';
  }
  return formatMinor(cents, currency, navigator.language);
}

/** "12", "12.5", "$12.50", "1,200.00" → cents; null when it isn't a price. */
export function parseMoney(text: string): number | null {
  const cleaned = text.replaceAll(/[^\d.]/g, '');
  if (cleaned === '' || !/^\d+(?:\.\d{0,2})?$/.test(cleaned)) {
    return null;
  }
  return Math.round(Number(cleaned) * 100);
}

/** Cents as the plain number an input shows ("12.50"). */
export function moneyInput(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);
}
