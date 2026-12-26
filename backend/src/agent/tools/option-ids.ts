import type { ChatOption } from '@repo/shared/agent';

/**
 * EXTERNAL-BACKEND-PLAN EB9.3: the option ids that make a run do something when the owner picks them (agree to what
 * Supabase bills, carry on after their part, publish once the app is real, build without a part). Only our own code may
 * write them: a model that could would turn a tap on "Blue" into a yes to a bill.
 */
const RESERVED = /^(?:backend-|app-|make-real|continue-first-build)/i;

export function isReservedOptionId(id: string): boolean {
  return RESERVED.test(id.trim());
}

/** The options of a question the model wrote: one with an id of ours gets a plain one instead. */
export function modelOptions(options: readonly ChatOption[]): ChatOption[] {
  const taken = new Set(options.map((option) => option.id));
  return options.map(({ id, label, recommended }, index) => {
    let own = id;
    if (isReservedOptionId(id)) {
      own = `choice-${index + 1}`;
      while (taken.has(own)) own += '-b';
      taken.add(own);
    }
    return { id: own, label, ...(recommended === undefined ? {} : { recommended }) };
  });
}
