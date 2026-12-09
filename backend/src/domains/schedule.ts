import type { DomainStatus } from '../database/entities';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** B12.4.5's polling schedule. `null` means the schedule is exhausted (→ `STALE`). */
export function computeNextCheckAt(
  connection: { createdAt: Date; status: DomainStatus },
  now: Date = new Date(),
): Date | null {
  if (connection.status === 'CONNECTED') {
    return new Date(now.getTime() + 6 * HOUR_MS);
  }
  const elapsedMs = now.getTime() - connection.createdAt.getTime();
  if (elapsedMs < 15 * MINUTE_MS) {
    return new Date(now.getTime() + MINUTE_MS);
  }
  if (elapsedMs < 2 * HOUR_MS) {
    return new Date(now.getTime() + 5 * MINUTE_MS);
  }
  if (elapsedMs < 72 * HOUR_MS) {
    return new Date(now.getTime() + 30 * MINUTE_MS);
  }
  return null;
}
