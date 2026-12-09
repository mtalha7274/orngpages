import { describe, expect, it, vi } from 'vitest';
import { costUsd, modelLimits, modelPrice } from './model-catalog';
import type { AiProvider } from './providers/provider';

// These tests pin the xAI plugin, whichever provider `active.ts` picks.
vi.mock('./providers/active', async () => ({
  AI_PROVIDER: (await vi.importActual<{ xai: AiProvider }>('./providers/xai')).xai,
}));

describe('model catalog', () => {
  it('prices Grok 4.1 Fast as grok-4.3, which xAI now serves and bills it as', () => {
    expect(modelPrice('grok-4-1-fast-reasoning')).toEqual(modelPrice('grok-4.3'));
    expect(modelPrice('grok-4-1-fast-non-reasoning').input).toBe(1.25);
  });

  it('bills cached input at the cache rate', () => {
    const cost = costUsd('grok-4.3', {
      inputTokens: 1_000_000,
      outputTokens: 0,
      cachedTokens: 400_000,
    });
    expect(cost).toBeCloseTo(0.6 * 1.25 + 0.4 * 0.2);
  });

  it('matches ids by prefix and falls back to the override window', () => {
    expect(modelLimits('grok-4-1-fast-reasoning').contextWindow).toBe(1_000_000);
    expect(modelLimits('unknown-model', 64_000).contextWindow).toBe(64_000);
  });
});
