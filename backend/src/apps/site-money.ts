import {
  APP_SETTINGS_PATH,
  appCurrency,
  countryForTimeZone,
  countryName,
  currencyForCountry,
} from '@repo/shared/app';

interface MoneyProject {
  intakeAnswers: { country?: string };
  siteSettings: { address?: { country?: string } };
}

/**
 * Where the business is: the country the owner's first message named, else the site's address, else (when the caller
 * has it) the owner's own, from their browser's time zone.
 */
export function businessCountry(
  project: MoneyProject,
  clientTimezone?: string | null,
): string | null {
  return (
    project.intakeAnswers.country ??
    project.siteSettings.address?.country ??
    countryForTimeZone(clientTimezone)
  );
}

/** The money a site's pages show by default (`<Price>`, `formatMoney`): see `appCurrency`. */
export function siteCurrency(
  files: ReadonlyMap<string, string>,
  country: string | null | undefined,
): string {
  return appCurrency(files.get(APP_SETTINGS_PATH), country);
}

/**
 * One line for the model: the currency every price and amount is in. An earlier build of the same prompt priced a
 * Pakistani owner's app in rupees and the next in pounds; nothing told the model which. Null when neither the site's
 * settings nor where the business is say.
 */
export function moneyLine(
  files: ReadonlyMap<string, string>,
  project: MoneyProject,
  clientTimezone?: string | null,
): string | null {
  const country = businessCountry(project, clientTimezone);
  if (!files.has(APP_SETTINGS_PATH) && !currencyForCountry(country)) return null;
  const currency = siteCurrency(files, country);
  const where =
    country && currencyForCountry(country) === currency ? ` (${countryName(country)})` : '';
  return `Money: ${currency}${where}. Every price and amount is in it unless the owner asks for another currency.`;
}
