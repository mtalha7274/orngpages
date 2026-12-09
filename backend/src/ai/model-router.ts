import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { CAPABLE_PURPOSES, currentModelTier } from './model-tier';
import type { LlmPurpose } from './types';

/** B7.1.4: which model serves each call purpose. Only the `AI_MODEL_*` env values, all required (you, 2026-11-10: no
 * code defaults). `draft` reuses the chat model (same quality bar for first-draft copy). */
@Injectable()
export class ModelRouter {
  constructor(private readonly config: AppConfigService) {}

  route(purpose: LlmPurpose | 'planner' | 'vision' | 'review' | 'assistant-capable'): string {
    const ai = this.config.get('ai');
    // AI-SETTINGS-PLAN AM2: the owner picked Capable for this turn.
    if (currentModelTier() === 'capable' && CAPABLE_PURPOSES.has(purpose)) {
      return ai.AI_MODEL_CAPABLE;
    }
    switch (purpose) {
      case 'vision':
        return ai.AI_MODEL_VISION;
      // BUILDER-QUALITY-PLAN BQ6.3: the visual check's reviewer.
      case 'review':
        return ai.AI_MODEL_REVIEW;
      // FOLLOW-THROUGH-PLAN T6: writes the first build's brief.
      case 'planner':
        return ai.AI_MODEL_PLANNER;
      case 'utility':
        return ai.AI_MODEL_UTILITY;
      // ORNGBOT-PLAN §9: a chat assistant's answers (Default's Fast, ORNGBOT-PRICING-PLAN BP0.13).
      case 'assistant':
        return ai.AI_MODEL_ASSISTANT;
      // BP0.13: Default's Most capable.
      case 'assistant-capable':
        return ai.AI_MODEL_ASSISTANT_CAPABLE;
      case 'build':
        return ai.AI_MODEL_BUILD;
      // AI-KEYS-PLAN AK5.1: AI inside owners' apps and their keys (GLM 5.3 Flash).
      case 'app':
        return ai.AI_MODEL_APP;
      default:
        return ai.AI_MODEL_CHAT;
    }
  }

  /** Takes a call when the lane's model is rate-limited or overloaded. `none` in the env: no fallback. */
  fallback(purpose: LlmPurpose | 'planner' | 'vision' | 'review' | 'assistant-capable'): string {
    const { AI_MODEL_CHAT_FALLBACK, AI_MODEL_BUILD_FALLBACK, AI_MODEL_CAPABLE_FALLBACK } =
      this.config.get('ai');
    if (currentModelTier() === 'capable' && CAPABLE_PURPOSES.has(purpose)) {
      return AI_MODEL_CAPABLE_FALLBACK === 'none' ? '' : AI_MODEL_CAPABLE_FALLBACK;
    }
    const configured =
      purpose === 'build'
        ? AI_MODEL_BUILD_FALLBACK
        : purpose === 'utility' ||
            purpose === 'planner' ||
            purpose === 'review' ||
            // ORNGBOT-PLAN §9: no fallback in v1; a failed answer becomes the message form.
            purpose === 'assistant' ||
            purpose === 'assistant-capable' ||
            // AK5.3: a failed call costs nothing and says "busy"; no second model behind it.
            purpose === 'app'
          ? ''
          : AI_MODEL_CHAT_FALLBACK;
    return configured === 'none' ? '' : configured;
  }
}
