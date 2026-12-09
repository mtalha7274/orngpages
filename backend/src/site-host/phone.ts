import { parsePhoneNumberFromString } from 'libphonenumber-js';

/** E.164, using the site's own country as the default region for a national-format number (B11.1.3). Returns
 * `null` rather than throwing on anything unparseable — callers treat that as "no phone given". */
export function normalizePhone(raw: string, defaultCountry: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = parsePhoneNumberFromString(trimmed, defaultCountry as never);
  return parsed?.isValid() ? parsed.number : null;
}
