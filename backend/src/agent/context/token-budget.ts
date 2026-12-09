import { estimateTokens } from '../../ai/estimate-tokens';

export interface BudgetThresholds {
  /** Total input tokens a run may use (model window capped by `AI_MAX_INPUT_TOKENS`). */
  budget: number;
  compactAt: number;
}

/** A6.3: a cheap estimate of what a prompt will cost in input tokens (≈ chars / 3.5, B7.3.3). */
export function estimatePromptTokens(parts: unknown[]): number {
  return parts.reduce<number>(
    (sum, part) => sum + estimateTokens(typeof part === 'string' ? part : JSON.stringify(part)),
    0,
  );
}

export function shouldCompact(tokens: number, thresholds: BudgetThresholds): boolean {
  return tokens > thresholds.budget * thresholds.compactAt;
}
