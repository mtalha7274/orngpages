/**
 * DYNAMIC-SITES-PLAN §16, DY4.2: keys an owner or a visitor pastes where they don't belong (the chat, a contact form,
 * an order note) are cut out before the text is stored or reaches a model. Payment keys first, plus a few common API
 * key shapes; the pattern must be specific enough never to eat ordinary words.
 */
const SECRET_PATTERNS: RegExp[] = [
  // Stripe secret, restricted and webhook signing keys (publishable `pk_` keys are public by design).
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bwhsec_[A-Za-z0-9+/=]{10,}/g,
  // OpenAI / OpenRouter / Anthropic style keys.
  /\bsk-(?:proj-|or-v1-|ant-)?[A-Za-z0-9_-]{20,}/g,
  // GitHub tokens, AWS access key ids, Slack tokens.
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  // AI-KEYS-PLAN AK2.2: OrngPages' own AI keys.
  /\bopk_(?:live|test)_[A-Za-z0-9]{8,}/g,
];

export const SCRUBBED_SECRET = '[key removed]';

/** The text with anything that looks like a secret key replaced; `found` says whether anything was. */
export function scrubSecrets(text: string): { text: string; found: boolean } {
  let found = false;
  let result = text;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, () => {
      found = true;
      return SCRUBBED_SECRET;
    });
  }
  return { text: result, found };
}

/**
 * CODE-EXPORT-PLAN CE1.19: the secret-looking values themselves, each once. For telling one key from another on the
 * server (as a hash); never for a log, an answer or a page.
 */
export function secretMatches(text: string): string[] {
  return [...new Set(SECRET_PATTERNS.flatMap((pattern) => text.match(pattern) ?? []))];
}
