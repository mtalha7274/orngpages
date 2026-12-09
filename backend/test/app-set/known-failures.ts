/**
 * J12: the cases that fail today, each with the plan item expected to fix it (docs/BUILDER-ENHANCEMENTS.md, J1 to
 * J11) or `none` when no item covers it. The suite runs these as `it.fails`, so it stays green now; when a fix lands
 * the case passes, `it.fails` turns red, and the entry comes out of this list (that's the case turning on).
 *
 * Never add an entry to hide a regression: only for cases that already failed when they were written.
 */
export interface KnownFailure {
  item: 'J1' | 'J2' | 'J4' | 'J5' | 'J6' | 'J7' | 'none';
  why: string;
}

export const KNOWN_FAILURES: Readonly<Record<string, KnownFailure>> = {};
