import type { AgentUIMessage } from '@repo/shared/agent';
import type { OwnerAsk } from '../agent-tool.interface';

/** EXTERNAL-BACKEND-PLAN EB9.3: only a tap on this answer agrees to what Supabase bills, for the run it starts. */
export const BACKEND_COST_YES = 'backend-cost-yes';
export const BACKEND_COST_NO = 'backend-cost-no';

export function costAsk(organization: string): OwnerAsk {
  return {
    stops: true,
    part: {
      type: 'options',
      data: {
        question: `Your app gets its own Supabase project for its data and sign-in. Supabase adds it to what “${organization}” pays there. Make it?`,
        options: [
          { id: BACKEND_COST_YES, label: 'Yes, make it' },
          { id: BACKEND_COST_NO, label: 'Not now' },
        ],
        allowFreeText: false,
        multiSelect: false,
        answeredOptionId: null,
        answeredOptionIds: [],
        planner: false,
        purpose: 'backend-cost',
      },
    },
  };
}

/**
 * Whether the owner's message agrees to that cost: a tap on yes, on the question our own code wrote right before it.
 * An option with the same id in any other question (the model writes those) counts for nothing.
 */
export function agreesToCost(
  message: AgentUIMessage | null | undefined,
  previous: AgentUIMessage | null | undefined,
): boolean {
  return (
    message?.metadata?.optionId === BACKEND_COST_YES &&
    Boolean(
      previous?.parts.some(
        (part) => part.type === 'data-options' && part.data.purpose === 'backend-cost',
      ),
    )
  );
}
