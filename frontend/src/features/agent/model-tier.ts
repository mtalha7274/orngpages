import { type ModelTier, ModelTierSchema } from '@repo/shared/agent';
import { create } from 'zustand';

const STORAGE_KEY = 'orngpages.modelTier';

function stored(): ModelTier {
  try {
    return ModelTierSchema.catch('fast').parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'fast';
  }
}

/**
 * AI-SETTINGS-PLAN AM2: the model picked in the chat, Fast (the default) or Capable. Kept in this browser, so the
 * owner's pick stays until they change it; each message carries it (`SubmitMessageRequest.tier`).
 */
export const useModelTierStore = create<{ tier: ModelTier; setTier: (tier: ModelTier) => void }>(
  (set) => ({
    tier: stored(),
    setTier: (tier) => {
      try {
        localStorage.setItem(STORAGE_KEY, tier);
      } catch {
        // Private mode: the pick lasts for this visit.
      }
      set({ tier });
    },
  }),
);

export const MODEL_TIER_OPTIONS: readonly { tier: ModelTier; label: string; help: string }[] = [
  { tier: 'fast', label: 'Fast (default)', help: 'Quick, and light on credits' },
  {
    tier: 'capable',
    label: 'Capable',
    help: 'A stronger model for harder work. Uses more credits',
  },
];
