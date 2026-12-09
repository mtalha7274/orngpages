import { z } from 'zod';

/**
 * DYNAMIC-SITES-PLAN §4: `app/settings.json`, what the AI sets up for the app and Undo should cover (currency,
 * timezone; store setup defaults from DY3). Settings the owner edits in the dashboard (fees, payment instructions)
 * live in the database (`projects.storeSettings`), not here.
 */

export const APP_SETTINGS_PATH = 'app/settings.json';

/** US first, then the UK (Q15). Every one has 2 decimal places, so `money` fields are cents, pence or paisa.
 * PROTOTYPE-QUALITY-PLAN PQ1.5: the countries our owners sell from (a Lahore bakery couldn't price in rupees). */
export const APP_CURRENCIES = [
  'USD',
  'GBP',
  'EUR',
  'CAD',
  'AUD',
  'NZD',
  'PKR',
  'INR',
  'BDT',
  'LKR',
  'AED',
  'SAR',
  'QAR',
  'EGP',
  'NGN',
  'KES',
  'ZAR',
  'SGD',
  'MYR',
  'PHP',
  'HKD',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'MXN',
  'BRL',
  'TRY',
] as const;
export type AppCurrency = (typeof APP_CURRENCIES)[number];

const EURO_COUNTRIES = [
  'AT',
  'BE',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
];

const COUNTRY_CURRENCY: Record<string, AppCurrency> = {
  US: 'USD',
  GB: 'GBP',
  CA: 'CAD',
  AU: 'AUD',
  NZ: 'NZD',
  PK: 'PKR',
  IN: 'INR',
  BD: 'BDT',
  LK: 'LKR',
  AE: 'AED',
  SA: 'SAR',
  QA: 'QAR',
  EG: 'EGP',
  NG: 'NGN',
  KE: 'KES',
  ZA: 'ZAR',
  SG: 'SGD',
  MY: 'MYR',
  PH: 'PHP',
  HK: 'HKD',
  CH: 'CHF',
  SE: 'SEK',
  NO: 'NOK',
  DK: 'DKK',
  PL: 'PLN',
  MX: 'MXN',
  BR: 'BRL',
  TR: 'TRY',
  ...Object.fromEntries(EURO_COUNTRIES.map((country) => [country, 'EUR' as const])),
};

/** PQ1.5: a store's currency from the business's country (ISO 3166 code); null when we don't price in its money. */
export function currencyForCountry(country: string | null | undefined): AppCurrency | null {
  return country ? (COUNTRY_CURRENCY[country.toUpperCase()] ?? null) : null;
}

/**
 * The time zones of the countries we price in, for the owner's country when their messages don't say where the
 * business is: a browser in Asia/Karachi is in Pakistan. A zone shared by several countries isn't here.
 */
const ZONE_COUNTRY: Record<string, string> = {
  ...Object.fromEntries(
    [
      'New_York',
      'Chicago',
      'Denver',
      'Phoenix',
      'Los_Angeles',
      'Anchorage',
      'Detroit',
      'Boise',
      'Indiana/Indianapolis',
      'Kentucky/Louisville',
    ].map((zone) => [`America/${zone}`, 'US']),
  ),
  'Pacific/Honolulu': 'US',
  ...Object.fromEntries(
    ['Toronto', 'Vancouver', 'Edmonton', 'Winnipeg', 'Halifax', 'St_Johns', 'Regina'].map(
      (zone) => [`America/${zone}`, 'CA'],
    ),
  ),
  ...Object.fromEntries(
    ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide', 'Hobart', 'Darwin'].map((zone) => [
      `Australia/${zone}`,
      'AU',
    ]),
  ),
  ...Object.fromEntries(
    ['Mexico_City', 'Monterrey', 'Tijuana', 'Cancun', 'Merida', 'Chihuahua'].map((zone) => [
      `America/${zone}`,
      'MX',
    ]),
  ),
  ...Object.fromEntries(
    ['Sao_Paulo', 'Manaus', 'Fortaleza', 'Recife', 'Bahia', 'Belem'].map((zone) => [
      `America/${zone}`,
      'BR',
    ]),
  ),
  'Europe/London': 'GB',
  'Europe/Dublin': 'IE',
  'Europe/Paris': 'FR',
  'Europe/Berlin': 'DE',
  'Europe/Madrid': 'ES',
  'Europe/Rome': 'IT',
  'Europe/Amsterdam': 'NL',
  'Europe/Brussels': 'BE',
  'Europe/Lisbon': 'PT',
  'Europe/Vienna': 'AT',
  'Europe/Helsinki': 'FI',
  'Europe/Athens': 'GR',
  'Europe/Tallinn': 'EE',
  'Europe/Riga': 'LV',
  'Europe/Vilnius': 'LT',
  'Europe/Luxembourg': 'LU',
  'Europe/Malta': 'MT',
  'Europe/Ljubljana': 'SI',
  'Europe/Bratislava': 'SK',
  'Europe/Zagreb': 'HR',
  'Asia/Nicosia': 'CY',
  'Europe/Zurich': 'CH',
  'Europe/Stockholm': 'SE',
  'Europe/Oslo': 'NO',
  'Europe/Copenhagen': 'DK',
  'Europe/Warsaw': 'PL',
  'Europe/Istanbul': 'TR',
  'Pacific/Auckland': 'NZ',
  'Asia/Karachi': 'PK',
  'Asia/Kolkata': 'IN',
  'Asia/Calcutta': 'IN',
  'Asia/Dhaka': 'BD',
  'Asia/Colombo': 'LK',
  'Asia/Dubai': 'AE',
  'Asia/Riyadh': 'SA',
  'Asia/Qatar': 'QA',
  'Africa/Cairo': 'EG',
  'Africa/Lagos': 'NG',
  'Africa/Nairobi': 'KE',
  'Africa/Johannesburg': 'ZA',
  'Asia/Singapore': 'SG',
  'Asia/Kuala_Lumpur': 'MY',
  'Asia/Manila': 'PH',
  'Asia/Hong_Kong': 'HK',
};

/** The owner's country from their browser's time zone (`Asia/Karachi` is PK); null when the zone doesn't say. */
export function countryForTimeZone(zone: string | null | undefined): string | null {
  return zone ? (ZONE_COUNTRY[zone] ?? null) : null;
}

/**
 * The money an app shows: `app/settings.json`'s currency when the site has one, else the business's country's (a
 * Lahore app in rupees), else US dollars.
 */
export function appCurrency(
  settingsFile: string | undefined,
  country: string | null | undefined,
): AppCurrency {
  if (settingsFile !== undefined) {
    try {
      const set = z
        .enum(APP_CURRENCIES)
        .safeParse((JSON.parse(settingsFile) as { currency?: unknown } | null)?.currency);
      if (set.success) return set.data;
    } catch {
      // An unreadable settings file says nothing; the build check reports it.
    }
  }
  return currencyForCountry(country) ?? 'USD';
}

/** Prices here are whole amounts in daily life ("Rs 3,500", never "Rs 3,500.00"). */
const WHOLE_UNIT_CURRENCIES = new Set(['PKR', 'INR', 'BDT', 'LKR', 'NGN', 'KES', 'EGP']);

/** Money in minor units (cents) as buyers read it, with the local symbol ("Rs 3,500", "£12.50"). Shared by the kit's
 * `<Price>`, the cart and checkout, so every price on a site reads the same. */
export function formatMoney(minor: number, currency: string, locale = 'en-US'): string {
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

function isTimeZone(value: string): boolean {
  try {
    return (
      new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone.length > 0
    );
  } catch {
    return false;
  }
}

export const AppSettingsSchema = z
  .object({
    version: z.literal(1),
    currency: z.enum(APP_CURRENCIES),
    /** IANA name (`America/New_York`): order times, opening hours, "this week". */
    timezone: z
      .string()
      .min(1)
      .max(64)
      .refine(isTimeZone, 'Use a time zone name like America/New_York'),
  })
  .strict();
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  version: 1,
  currency: 'USD',
  timezone: 'America/New_York',
};
