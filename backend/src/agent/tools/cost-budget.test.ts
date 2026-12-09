import { ACTION_HOLD_USD } from '@repo/shared/plans';
import { describe, expect, it } from 'vitest';
import { usageFromStep } from '../../ai/usage-from-step';
import { emptyRunToolState, withinCostBudget } from './ai-sdk-adapter';

/** A GLM 5.3 build step as PrimeIntellect served it: our estimate was $0.0043, the bill $0.0064 (Z12 report). */
const STEP = {
  usage: { inputTokens: 8920, outputTokens: 468, inputTokenDetails: { cacheReadTokens: 7168 } },
  providerMetadata: { openrouter: { usage: { cost: 0.0064 } } },
};

/** PRICING-UPDATED-PLAN Z12.6: the runner's per-job cap counts what each call was billed, not our estimate. */
describe('withinCostBudget with billed costs', () => {
  it('stops a job once billed calls reach its cap, even when the estimate is lower', () => {
    const state = emptyRunToolState();
    state.budgetUsd = ACTION_HOLD_USD.quick;
    let calls = 0;
    while (withinCostBudget(state) && calls < 1_000) {
      const usage = usageFromStep(STEP, 'z-ai/glm-5.3');
      state.costUsd += usage.costUsd;
      state.priciestCallUsd = Math.max(state.priciestCallUsd, usage.costUsd);
      calls += 1;
    }
    expect(state.costUsd).toBeLessThanOrEqual(ACTION_HOLD_USD.quick);
    expect(state.costUsd + state.priciestCallUsd).toBeGreaterThan(ACTION_HOLD_USD.quick);
    expect(calls).toBe(Math.floor(ACTION_HOLD_USD.quick / 0.0064));
  });
});
