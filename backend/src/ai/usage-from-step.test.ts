import { describe, expect, it } from 'vitest';
import { costUsd } from './model-catalog';
import { billedUsdOf, usageFromStep } from './usage-from-step';

const TOKENS = {
  inputTokens: 8920,
  outputTokens: 468,
  inputTokenDetails: { cacheReadTokens: 7168 },
};

/** PRICING-UPDATED-PLAN Z12.4: every agent, router, compaction and title call is costed here. */
describe('usageFromStep', () => {
  it('costs a call at what OpenRouter billed, and keeps our estimate and the generation id', () => {
    const usage = usageFromStep(
      {
        usage: TOKENS,
        providerMetadata: { openrouter: { usage: { cost: 0.006376 } } },
        response: { id: 'gen-1' },
      },
      'z-ai/glm-5.3',
    );
    expect(usage).toMatchObject({
      costUsd: 0.006376,
      billedUsd: 0.006376,
      generationId: 'gen-1',
      cachedTokens: 7168,
    });
    expect(usage.estimatedUsd).toBeCloseTo(
      costUsd('z-ai/glm-5.3', { inputTokens: 8920, outputTokens: 468, cachedTokens: 7168 }),
    );
  });

  it('falls back to the catalog estimate when the provider reports no cost', () => {
    const usage = usageFromStep({ usage: TOKENS }, 'z-ai/glm-5.3');
    expect(usage.billedUsd).toBeNull();
    expect(usage.costUsd).toBe(usage.estimatedUsd);
  });

  it('Z12.3: the GLM 5.3 fallback is the host price, so it matches a billed call', () => {
    const usage = usageFromStep({ usage: TOKENS }, 'z-ai/glm-5.3');
    expect(usage.costUsd).toBeCloseTo(0.006376, 6);
  });

  it('ignores a cost that is missing or not a number', () => {
    expect(billedUsdOf(undefined)).toBeNull();
    expect(billedUsdOf({ openrouter: { usage: { cost: 'free' } } })).toBeNull();
    expect(billedUsdOf({ openrouter: { usage: {} } })).toBeNull();
  });
});
