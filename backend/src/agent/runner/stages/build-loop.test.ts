import { describe, expect, it } from 'vitest';
import { LlmError } from '../../../ai/types';
import { providerFault } from './build-loop';

/** A planned build that hits the provider's own fault carries on, on the fallback model (golden runs, 2026-10-23/24). */
describe('providerFault', () => {
  it.each([
    'The model is repeating the same chunk',
    'Failed to process successful response',
    'upstream connect error',
  ])('is the provider\'s fault: "%s"', (message) => {
    expect(providerFault(new LlmError('UNKNOWN', message))).toBe(true);
  });

  it("is not the provider's fault when the build broke something", () => {
    expect(providerFault(new LlmError('UNKNOWN', 'Tool call failed'))).toBe(false);
  });
});
