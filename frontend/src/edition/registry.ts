import { EDITION as SELF_HOSTED } from './self-hosted';
import type { BillingSlots, DashboardEdition } from './types';

let current: DashboardEdition = SELF_HOSTED;

/** `main.tsx` (and the test setup) register the edition from `@edition` before anything renders. */
export function setEdition(next: DashboardEdition): void {
  current = next;
}

/** The running edition (OPEN-SOURCE-PLAN OS1.3.7). Read it while rendering or in a handler, never at import time. */
export function edition(): DashboardEdition {
  return current;
}

/** Without billing (self-hosted): every owner may publish, nothing is metered, the one owner has no plan. */
const UNMETERED: Pick<BillingSlots, 'useEntitlement' | 'useCredits' | 'usePlanLabel'> = {
  useEntitlement: () => ({ entitled: true, isLoading: false }),
  useCredits: () => ({ data: undefined }),
  usePlanLabel: () => 'Owner',
};

// The edition is set before the first render and never changes, so each of these calls the same hook every render.
const billing = () => current.billing ?? UNMETERED;

/** Whether the owner can publish right now: the plan's answer, or always yes without billing. */
export function useEntitlement(): { entitled: boolean; isLoading: boolean } {
  return billing().useEntitlement();
}

/** The credit balance while credits are enforced; no data without billing. */
export function useCreditBalance(): { data: { total: number; enforced: boolean } | undefined } {
  return billing().useCredits();
}

/** The plan under the owner's name ("Pro plan"); "Owner" without billing (a self-hosted install's one owner). */
export function usePlanLabel(): string {
  return billing().usePlanLabel();
}
