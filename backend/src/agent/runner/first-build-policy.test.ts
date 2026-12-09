import { describe, expect, it } from 'vitest';
import { ACTION_HOLD_USD, creditsToMicros } from '@repo/shared/plans';
import { FIRST_BUILD_POLICY, runBudgetUsd } from './first-build-policy';
import { emptyRunToolState, refillBudget } from '../tools/ai-sdk-adapter';

describe('first-build MVP operating limits', () => {
  it('has no money limit, welcome credits included: only the balance limits a job (OFFER-PLAN OF5.3)', () => {
    expect(FIRST_BUILD_POLICY).not.toHaveProperty('targetUsd');
    expect(FIRST_BUILD_POLICY).not.toHaveProperty('ceilingUsd');
    // 50 credits: the hosted product's welcome credits.
    expect(runBudgetUsd('build', creditsToMicros(50))).toBe(0.5);
    expect(runBudgetUsd('build', creditsToMicros(500))).toBe(5);
    // A run no one pays for (our team, credits off) stops at its starting hold.
    expect(runBudgetUsd('build', null)).toBe(ACTION_HOLD_USD.build);
  });

  it('holds more as it spends, and stops for credits only when the balance is gone', async () => {
    const state = emptyRunToolState();
    state.budgetUsd = 0.6;
    state.costUsd = 0.5;
    state.priciestCallUsd = 0.08;
    let balanceUsd = 0.3;
    state.holdMore = () => {
      const extra = Math.min(0.6, balanceUsd);
      balanceUsd -= extra;
      state.budgetUsd += extra;
      return Promise.resolve(extra > 0 ? 'more' : 'empty');
    };
    expect(await refillBudget(state)).toBe(true);
    expect(state.budgetUsd).toBeCloseTo(0.9);
    state.costUsd = 0.85;
    expect(await refillBudget(state)).toBe(false);
    expect(state.cutOff).toBe('credits');
  });

  it('uses a smaller actual balance, and the starting hold when no one pays', () => {
    expect(runBudgetUsd('build', creditsToMicros(9))).toBe(0.09);
    expect(runBudgetUsd('redesign', null)).toBe(ACTION_HOLD_USD.redesign);
    expect(runBudgetUsd('quick', null)).toBe(ACTION_HOLD_USD.quick);
  });

  it('writes a new project in one reply plus one repair; an app also tests itself (EN14)', () => {
    expect(FIRST_BUILD_POLICY.replySteps).toBe(2);
    expect(FIRST_BUILD_POLICY.appReplySteps).toBeLessThanOrEqual(5);
  });
});
