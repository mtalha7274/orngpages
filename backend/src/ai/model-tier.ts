import { AsyncLocalStorage } from 'node:async_hooks';
import type { ModelTier } from '@repo/shared/agent';

/**
 * AI-SETTINGS-PLAN AM2: the model tier of the run being worked on. The runner sets it once around the whole turn, so
 * every model call inside (chat, build, planner, retries, fallbacks) picks it up without passing it through each one.
 */
const storage = new AsyncLocalStorage<ModelTier>();

export function withModelTier<T>(tier: ModelTier, work: () => Promise<T>): Promise<T> {
  return storage.run(tier, work);
}

/** Fast outside a run (titles, OrngBot, apps, scripts). */
export function currentModelTier(): ModelTier {
  return storage.getStore() ?? 'fast';
}

/** AM0.4 (you, 2026-12-08): what Capable upgrades. Titles, routing, images and the visual check stay on their models. */
export const CAPABLE_PURPOSES: ReadonlySet<string> = new Set(['chat', 'build', 'planner']);
