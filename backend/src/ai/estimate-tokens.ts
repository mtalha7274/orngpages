/** Roughly how many characters one token is, for English text and code. */
export const CHARS_PER_TOKEN = 3.5;

/** B7.3.3: a cheap token estimate (≈ chars/3.5) — good enough for a context-budget check, not billing. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
