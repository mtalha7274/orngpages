/** Unique key for POSTs that must not be applied twice (chat turns, publish). */
export function idempotencyKey(): string {
  return crypto.randomUUID();
}
