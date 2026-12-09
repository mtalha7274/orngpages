import { createHash } from 'node:crypto';
import type { SeedIds } from '@repo/shared/app';

/** A UUID (version 4 layout) made from `text`, so the same seed row or person gets the same id on every load. */
export function stableUuid(text: string): string {
  const hex = createHash('sha256').update(text).digest('hex');
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * BUILDER-ENHANCEMENTS J4: ids for a project's seed. Stable, so reloading the seed after an edit keeps every link the
 * preview member made to a sample row (a like, a message), and the demo member is the same account each time.
 */
export function seedIds(projectId: string): SeedIds {
  return {
    person: (key) => stableUuid(`${projectId}:seed-person:${key}`),
    row: (collection, key) => stableUuid(`${projectId}:seed-row:${collection}:${key}`),
  };
}
