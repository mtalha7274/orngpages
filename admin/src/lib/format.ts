import { formatCredits, MICROS_PER_CREDIT } from '@repo/shared/plans';

const usdFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdPrecise = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const numberFormat = new Intl.NumberFormat('en-US');
const compactFormat = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

export const usd = (value: number): string => usdFormat.format(value);
/** AI costs are often fractions of a cent. */
export const usdCost = (value: number): string =>
  value !== 0 && Math.abs(value) < 1 ? usdPrecise.format(value) : usdFormat.format(value);
export const count = (value: number): string => numberFormat.format(value);
/** Credits from micro-dollars (1 credit = 10,000), one decimal (PRICING-UPDATED-PLAN Z3.10). */
export const credits = (micros: number): string => formatCredits(micros);
/** Micro-dollars as a plain number of credits, for charts. */
export const creditsValue = (micros: number): number => micros / MICROS_PER_CREDIT;
export const compact = (value: number): string => compactFormat.format(value);
export const plural = (value: number, word: string): string =>
  `${numberFormat.format(value)} ${word}${value === 1 ? '' : 's'}`;
export const percent = (value: number | null): string =>
  value === null ? '-' : `${Math.round(value * 100)}%`;

export function date(value: string | null | undefined): string {
  return value
    ? new Date(value).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : '-';
}

export function dateTime(value: string | null | undefined): string {
  return value
    ? new Date(value).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '-';
}

export function ago(value: string | null | undefined): string {
  if (!value) {
    return '-';
  }
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 60 ? `${days}d ago` : date(value);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `datetime-local` input value ↔ ISO. */
export function toLocalInput(value: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
  return value ? new Date(value).toISOString() : null;
}
