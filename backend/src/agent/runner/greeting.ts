/**
 * CHAT-RELIABILITY-PLAN R6.1: a new site's first message that is only a greeting ("hi", "hello there", "salam")
 * gets a warm, fixed reply with no model call. Anything with more in it goes to the model as before.
 */
const GREETING_RE =
  /^(?:hi+|hello+|hey+|hiya|howdy|yo|greetings|hola|bonjour|ciao|namaste|salam|salaam|as+alam+u?\s*(?:o|u)?\s*alaikum|good\s+(?:morning|afternoon|evening|day)|what'?s\s+up|sup)(?:\s+(?:there|all|everyone|team|again))?[\s!.,?~:)(👋🙂😊]*$/iu;

export function isPlainGreeting(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.split(/\s+/).length <= 4 && GREETING_RE.test(trimmed);
}

/** R6.1's fixed reply is for a message that is only a greeting: one with images or files attached (CHAT-ATTACHMENTS-PLAN
 * FA5.4, "hi" plus a brief.md) goes to the model. */
export function greetsOnly(
  text: string,
  metadata: { attachmentAssetIds?: readonly string[]; textFiles?: readonly unknown[] } | undefined,
): boolean {
  return (
    isPlainGreeting(text) &&
    (metadata?.attachmentAssetIds ?? []).length === 0 &&
    (metadata?.textFiles ?? []).length === 0
  );
}

const VARIANTS = [
  (hi: string) =>
    `${hi} I'll build it for you, no forms or templates. Tell me about your business in a sentence: what you do and where. For example: "A family bakery in Leeds, known for custom cakes."`,
  (hi: string) =>
    `${hi} Describe your business in a sentence or two (what you do, and where) and I'll build it straight away. A link to your Instagram or Google Maps page works too.`,
  (hi: string) =>
    `${hi} Let's get your project made. What does your business do, and where are you based? One sentence is plenty, like "Mobile dog groomer covering North London."`,
] as const;

/** The owner's first name when signup collected one; a variant picked from the run id, so it varies but a
 * replayed run says the same thing. */
export function greetingReply(ownerName: string | null, seed: string): string {
  const first = ownerName?.trim().split(/\s+/)[0];
  const hi = first ? `Hi ${first}!` : 'Hi there!';
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return VARIANTS[hash % VARIANTS.length]!(hi);
}
