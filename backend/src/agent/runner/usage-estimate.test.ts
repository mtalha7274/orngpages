import { describe, expect, it } from 'vitest';
import { cutOffUsage } from './usage-estimate';

describe('cutOffUsage', () => {
  it('charges all estimated input uncached when nothing finished before it', () => {
    expect(cutOffUsage(30_000, 50, null)).toEqual({
      inputTokens: 30_000,
      outputTokens: 50,
      cachedTokens: 0,
    });
  });

  it("scales the estimate by the previous step's real count and treats that prompt as cached", () => {
    // The test build: the step before reported 40,200 tokens for an estimate of 52,000.
    const usage = cutOffUsage(57_925, 70, { estimated: 52_000, actual: 40_200 });
    expect(usage.inputTokens).toBe(Math.round(57_925 * (40_200 / 52_000)));
    expect(usage.cachedTokens).toBe(40_200);
    expect(usage.outputTokens).toBe(70);
  });

  it('never estimates below the prompt the previous step really sent', () => {
    expect(cutOffUsage(10_000, 0, { estimated: 40_000, actual: 20_000 }).inputTokens).toBe(20_000);
  });
});
