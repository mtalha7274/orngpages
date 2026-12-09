/** A finished step of the same model loop: our prompt estimate for it and the tokens the provider reported. */
export interface FinishedStepTokens {
  estimated: number;
  actual: number;
}

/**
 * Q1.4 / CB21: what a cut-off call (no usage reported) is charged as. Calibrated by the step before it in the same
 * loop: our character-based estimate is scaled by that step's real count (it read 58k for a 40k prompt), and that
 * step's prompt counts as cached, since the next call only extends it on the same host. Without a finished step
 * before it, all input is uncached, as before. A cut-off call in a test build (2026-10-17) was charged $0.081 for
 * about a cent of real use.
 */
export function cutOffUsage(
  estimatedInput: number,
  outputTokens: number,
  previous: FinishedStepTokens | null,
): { inputTokens: number; outputTokens: number; cachedTokens: number } {
  if (!previous || previous.estimated <= 0 || previous.actual <= 0) {
    return { inputTokens: estimatedInput, outputTokens, cachedTokens: 0 };
  }
  const ratio = Math.min(1, previous.actual / previous.estimated);
  const inputTokens = Math.max(previous.actual, Math.round(estimatedInput * ratio));
  return { inputTokens, outputTokens, cachedTokens: Math.min(inputTokens, previous.actual) };
}
