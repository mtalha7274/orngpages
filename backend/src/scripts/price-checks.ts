/** The model price checks `ops:price-check` runs, for an edition's own checks too (its product's models). */
import { catalogEntry } from '../ai/model-catalog';
import type { ModelPrice } from '../ai/providers/provider';

/** Flag a price, or a billed/estimated ratio, more than this far off. */
export const DRIFT = 0.1;

export interface Price {
  prompt?: string;
  completion?: string;
  input_cache_read?: string;
  /** A promotion's share off (0.5 is half price); the other fields are already discounted. */
  discount?: number;
}

export interface Endpoint {
  provider_name: string;
  tag?: string;
  quantization?: string;
  /** `flex`, `priority`, `fast`, `ultrafast`: tiers a request must opt into, which ours never do. */
  service_tier?: string | null;
  context_length?: number;
  max_completion_tokens?: number | null;
  pricing: Price & { overrides?: (Price & { min_prompt_tokens: number })[] };
}

/** OpenRouter's model listing, the fields `checkModelPrices` reads. */
interface Listed {
  id: string;
  context_length?: number;
  pricing?: Price;
  top_provider?: { max_completion_tokens?: number | null };
  reasoning?: { mandatory?: boolean };
}

/** USD per million tokens, from OpenRouter's per-token string. */
export function perMillion(value: string | undefined): number {
  return Math.round(Number(value ?? 0) * 1_000_000 * 10_000) / 10_000;
}

export function drifted(actual: number, expected: number): boolean {
  return expected > 0 ? Math.abs(actual - expected) / expected > DRIFT : actual > 0;
}

export function priceText(price: ModelPrice): string {
  return `${price.input} / ${price.output} / ${price.cached}`;
}

export function priceOf(pricing: Price): ModelPrice {
  return {
    input: perMillion(pricing.prompt),
    output: perMillion(pricing.completion),
    cached: perMillion(pricing.input_cache_read),
  };
}

/** The price without a promotion, so the catalog doesn't go stale when one ends (BA22.4). */
export function fullPriceOf(pricing: Price): ModelPrice {
  const share = 1 - (pricing.discount ?? 0);
  const price = priceOf(pricing);
  const full = (value: number) => Math.round((value / share) * 10_000) / 10_000;
  return share > 0 && share < 1
    ? { input: full(price.input), output: full(price.output), cached: full(price.cached) }
    : price;
}

export function samePrice(a: ModelPrice, b: ModelPrice): boolean {
  return a.input === b.input && a.output === b.output && a.cached === b.cached;
}

export async function listedModels(): Promise<Map<string, Listed>> {
  const response = await fetch('https://openrouter.ai/api/v1/models', {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    return new Map();
  }
  const body = (await response.json()) as { data?: Listed[] };
  return new Map((body.data ?? []).map((model) => [model.id, model]));
}

export async function endpointsFor(model: string): Promise<Endpoint[]> {
  const response = await fetch(`https://openrouter.ai/api/v1/models/${model}/endpoints`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    return [];
  }
  const body = (await response.json()) as { data?: { endpoints?: Endpoint[] } };
  return body.data?.endpoints ?? [];
}

/**
 * Every model in `ids` (a product's model picker, ORNGBOT-APP-PLAN BA22) must have a catalog entry that matches
 * OpenRouter exactly: its cheapest standard host's full price, without any promotion (answers are charged OpenRouter's billed
 * cost, so this is only the fallback; opt-in service tiers like `flex` and `priority` are left out, dearer regional
 * hosts are shown as the range, and a promotion is shown as a note), whether it must reason,
 * its context window and output limit. Long-context prices are printed for reference. Returns the mismatches.
 */
export async function checkModelPrices(title: string, ids: readonly string[]): Promise<number> {
  console.log(`\n${title} vs OpenRouter (input / output / cached, USD per million tokens)`);
  const listed = await listedModels();
  let mismatches = 0;
  for (const id of ids) {
    const entry = catalogEntry(id);
    // eslint-disable-next-line no-await-in-loop -- a dozen models, one public request each
    const endpoints = (await endpointsFor(id)).filter((e) => !e.service_tier);
    const model = listed.get(id);
    const problems: string[] = [];
    if (!entry) problems.push('no catalog entry');
    if (!model || endpoints.length === 0) problems.push('not on OpenRouter');
    if (!entry || !model || endpoints.length === 0) {
      mismatches += 1;
      console.log(`  ${id}: MISMATCH ${problems.join(', ')}`);
      continue;
    }
    const prices = endpoints
      .map((e) => fullPriceOf(e.pricing))
      .toSorted((a, b) => a.input - b.input);
    const discount = endpoints[0]?.pricing.discount ?? 0;
    const cheapest = prices[0]!;
    const priciest = prices[prices.length - 1]!;
    if (!samePrice(entry.price, cheapest)) {
      problems.push(`price ${priceText(entry.price)}, OpenRouter ${priceText(cheapest)}`);
    }
    const mustReason = model.reasoning?.mandatory === true;
    if ((entry.reasoningRequired === true) !== mustReason) {
      problems.push(`reasoningRequired should be ${mustReason}`);
    }
    if (model.context_length && entry.limits.contextWindow !== model.context_length) {
      problems.push(`context ${entry.limits.contextWindow}, OpenRouter ${model.context_length}`);
    }
    const maxOutput = model.top_provider?.max_completion_tokens;
    if (maxOutput && entry.limits.maxOutputTokens !== maxOutput) {
      problems.push(`max output ${entry.limits.maxOutputTokens}, OpenRouter ${maxOutput}`);
    }
    const notes = [
      samePrice(cheapest, priciest) ? '' : `hosts ${priceText(cheapest)} to ${priceText(priciest)}`,
      discount > 0
        ? `${Math.round(discount * 100)}% off for now: ${priceText(priceOf(endpoints[0]!.pricing))}`
        : '',
      ...(endpoints[0]?.pricing.overrides ?? []).map(
        (tier) => `above ${tier.min_prompt_tokens / 1000}k input ${priceText(priceOf(tier))}`,
      ),
    ].filter(Boolean);
    if (problems.length > 0) mismatches += 1;
    console.log(
      `  ${id}: ${problems.length > 0 ? `MISMATCH ${problems.join('; ')}` : `ok ${priceText(entry.price)}`}${notes.length > 0 ? ` (${notes.join('; ')})` : ''}`,
    );
  }
  console.log(
    mismatches === 0
      ? `  all ${ids.length} match`
      : `  ${mismatches} of ${ids.length} don't match: fix the catalog (ai/providers/openrouter.ts and its dev copy, or the edition's registerModels)`,
  );
  return mismatches;
}
