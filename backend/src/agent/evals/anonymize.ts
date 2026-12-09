/**
 * CHAT-BUILDER-PLAN Y1.5: an owner's message made safe for a test fixture in git. Emails, links, phone numbers,
 * handles, street addresses and the names we know (business, owner) become made-up ones. The raw text stays in the
 * production database. Unknown names in free text can't be found this way, so a person still reads each case before
 * it's committed (`ops:eval-cases` says so).
 */
export function anonymize(
  text: string,
  known: { names?: (string | null | undefined)[] } = {},
): string {
  let out = text;
  for (const name of known.names ?? []) {
    const trimmed = name?.trim();
    if (trimmed && trimmed.length >= 3) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, 'gi'), 'Example Co');
    }
  }
  return (
    out
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'hello@example.com')
      .replace(/\bhttps?:\/\/\S+/gi, 'https://example.com')
      .replace(
        /\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|uk|us|ca|au|de|fr|es|it|nl|pk|in|ae|sa|site|app|dev|shop|store|biz|info|me)\b(?:\/\S*)?/gi,
        'example.com',
      )
      // 7+ digits with the usual separators: phone numbers, not prices or years.
      .replace(/\+?\d(?:[\s().-]*\d){6,}/g, '+1 555 0100')
      .replace(/(^|\s)@\w{2,}/g, '$1@example')
      .replace(
        /\b\d{1,5}\s+(?:[A-Z][\w'-]*\s+){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Way|Court|Ct|Place|Pl|Close|Crescent)\b/g,
        '12 Example Road',
      )
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
