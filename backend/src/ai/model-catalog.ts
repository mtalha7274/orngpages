import { AI_PROVIDER } from './providers/active';
import type { CatalogEntry, ModelLimits, ModelPrice } from './providers/provider';
import type { LlmUsage } from './types';

export type { ModelLimits, ModelPrice } from './providers/provider';

/** The active provider's models (A3.2), matched by prefix. Anything not listed falls back to
 * `AI_CONTEXT_WINDOW_OVERRIDE` (or 128k) and a price above any listed model's, so budgets never under-count. */
const KNOWN: [prefix: string, entry: CatalogEntry][] = [...AI_PROVIDER.catalog];

/**
 * Models an edition's own features use (OrngBot's model picker, hosted), added to the provider's catalog when the
 * edition loads, so a new one needs no change in the core. An id the catalog already has keeps the catalog's entry.
 * Longest prefix first, as in the catalog, so `openai/gpt-5-mini` still wins over `openai/gpt-5`.
 */
export function registerModels(entries: readonly [prefix: string, entry: CatalogEntry][]): void {
  for (const [prefix, entry] of entries) {
    if (!KNOWN.some(([known]) => known === prefix)) KNOWN.push([prefix, entry]);
  }
  KNOWN.sort((a, b) => b[0].length - a[0].length);
}

/** The catalog's own entry for exactly this id (not a prefix match), for checks against the provider's listing. */
export function catalogEntry(modelId: string): CatalogEntry | undefined {
  return KNOWN.find(([prefix]) => prefix === modelId)?.[1];
}

const DEFAULT_CONTEXT_WINDOW = 128_000;
/** Chat replies are far smaller than a model's output limit; the cap bounds a runaway reply's cost. */
const DEFAULT_MAX_OUTPUT_TOKENS = 8_192;
const UNKNOWN_PRICE: ModelPrice = { input: 2, output: 12, cached: 0.5 };

function entryFor(modelId: string): CatalogEntry | undefined {
  return KNOWN.find(([prefix]) => modelId.startsWith(prefix))?.[1];
}

/** Whether the model reads images (screenshots, attachments). Unknown models are assumed to. */
export function modelSupportsVision(modelId: string): boolean {
  return entryFor(modelId)?.vision ?? true;
}

/** The reasoning effort a model is actually sent: `none` becomes `low` for a model that can't turn it off. */
export function effortFor<T extends string>(modelId: string, effort: T): T | 'low' {
  return effort === 'none' && entryFor(modelId)?.reasoningRequired ? 'low' : effort;
}

/** The model can't turn reasoning off (OpenRouter's GLM and Grok 4.7 endpoints). */
export function reasoningRequired(modelId: string): boolean {
  return entryFor(modelId)?.reasoningRequired === true;
}

/** AGENT-QUALITY-PLAN AQ2.1: the model maker's recommended sampling for agent calls, or nothing (host defaults). */
export function samplingFor(modelId: string): { temperature?: number; topP?: number } {
  return entryFor(modelId)?.sampling ?? {};
}

/** Thinking a must-reason model does before it answers counts as output, so a short answer needs room for it. */
const REASONING_ALLOWANCE_TOKENS = 1_024;

/** An output cap for a short answer (a lane word, a title): with room for the reasoning when it can't be off. */
export function answerTokens(modelId: string, tokens: number): number {
  return entryFor(modelId)?.reasoningRequired ? tokens + REASONING_ALLOWANCE_TOKENS : tokens;
}

export function modelLimits(modelId: string, contextWindowOverride?: number): ModelLimits {
  return (
    entryFor(modelId)?.limits ?? {
      contextWindow: contextWindowOverride ?? DEFAULT_CONTEXT_WINDOW,
      maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    }
  );
}

/** The input budget a run may actually use: the model's window, capped by `AI_MAX_INPUT_TOKENS` so a
 * 1M-token model doesn't run up a huge bill on one chat. */
export function inputBudget(modelId: string, maxInputTokens: number, override?: number): number {
  return Math.min(modelLimits(modelId, override).contextWindow, maxInputTokens);
}

export function modelPrice(modelId: string, now = new Date()): ModelPrice {
  const entry = entryFor(modelId);
  if (!entry) {
    return UNKNOWN_PRICE;
  }
  return entry.intro && now < new Date(entry.intro.until) ? entry.intro.price : entry.price;
}

/** Z12: a call's usage, costed at what the provider billed when it said, else at our catalog estimate. */
export function usageWithCost(
  modelId: string,
  tokens: Pick<LlmUsage, 'inputTokens' | 'outputTokens' | 'cachedTokens'>,
  billed: { billedUsd: number | null; generationId: string | null },
): LlmUsage {
  const estimatedUsd = costUsd(modelId, tokens);
  return {
    ...tokens,
    costUsd: billed.billedUsd ?? estimatedUsd,
    estimatedUsd,
    billedUsd: billed.billedUsd,
    generationId: billed.generationId,
  };
}

/** The catalog estimate. Calls are priced from the token counts, so every model is costed the same way. Cached input
 * tokens are part of `inputTokens` and billed at the cache rate instead; output includes thinking tokens. Z12: only
 * a fallback for calls whose provider reports no cost; a host can charge more than the catalog says. */
export function costUsd(
  modelId: string,
  usage: Pick<LlmUsage, 'inputTokens' | 'outputTokens' | 'cachedTokens'>,
  now = new Date(),
): number {
  const price = modelPrice(modelId, now);
  const cached = Math.min(usage.cachedTokens, usage.inputTokens);
  return (
    ((usage.inputTokens - cached) * price.input +
      cached * price.cached +
      usage.outputTokens * price.output) /
    1_000_000
  );
}
