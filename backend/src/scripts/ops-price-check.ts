import { ASSISTANT_MODEL_IDS } from '@repo/shared/assistant';
import { AI_PROVIDER } from '../ai/providers/active';
import type { CatalogEntry, ModelPrice } from '../ai/providers/provider';
import { createDataSource } from '../database/data-source';

/** Flag a price, or a billed/estimated ratio, more than this far off. */
const DRIFT = 0.1;

interface Price {
  prompt?: string;
  completion?: string;
  input_cache_read?: string;
  /** A promotion's share off (0.5 is half price); the other fields are already discounted. */
  discount?: number;
}

interface Endpoint {
  provider_name: string;
  tag?: string;
  quantization?: string;
  /** `flex`, `priority`, `fast`, `ultrafast`: tiers a request must opt into, which ours never do. */
  service_tier?: string | null;
  context_length?: number;
  max_completion_tokens?: number | null;
  pricing: Price & { overrides?: (Price & { min_prompt_tokens: number })[] };
}

/** OpenRouter's model listing, the fields the OrngBot check reads. */
interface Listed {
  id: string;
  context_length?: number;
  pricing?: Price;
  top_provider?: { max_completion_tokens?: number | null };
  reasoning?: { mandatory?: boolean };
}

interface UsageRow {
  model: string;
  host: string | null;
  calls: string;
  billed: string;
  estimated: string;
}

/** USD per million tokens, from OpenRouter's per-token string. */
function perMillion(value: string | undefined): number {
  return Math.round(Number(value ?? 0) * 1_000_000 * 10_000) / 10_000;
}

function drifted(actual: number, expected: number): boolean {
  return expected > 0 ? Math.abs(actual - expected) / expected > DRIFT : actual > 0;
}

function priceText(price: ModelPrice): string {
  return `${price.input} / ${price.output} / ${price.cached}`;
}

function priceOf(pricing: Price): ModelPrice {
  return {
    input: perMillion(pricing.prompt),
    output: perMillion(pricing.completion),
    cached: perMillion(pricing.input_cache_read),
  };
}

/** The price without a promotion, so the catalog doesn't go stale when one ends (BA22.4). */
function fullPriceOf(pricing: Price): ModelPrice {
  const share = 1 - (pricing.discount ?? 0);
  const price = priceOf(pricing);
  const full = (value: number) => Math.round((value / share) * 10_000) / 10_000;
  return share > 0 && share < 1
    ? { input: full(price.input), output: full(price.output), cached: full(price.cached) }
    : price;
}

function samePrice(a: ModelPrice, b: ModelPrice): boolean {
  return a.input === b.input && a.output === b.output && a.cached === b.cached;
}

async function listedModels(): Promise<Map<string, Listed>> {
  const response = await fetch('https://openrouter.ai/api/v1/models', {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    return new Map();
  }
  const body = (await response.json()) as { data?: Listed[] };
  return new Map((body.data ?? []).map((model) => [model.id, model]));
}

async function endpointsFor(model: string): Promise<Endpoint[]> {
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
 * `pnpm ops:price-check [days]` (PRICING-UPDATED-PLAN Z12.8): is the model catalog still right? Credits and caps use
 * what the provider billed; the catalog is only the fallback, but a stale one hides a cost jump. Prints, for the last
 * N days (default 7):
 * - per model and host, what was billed against our estimate (flagged when more than 10% apart)
 * - per catalog model, the catalog price against OpenRouter's price at each host that served it (no key needed)
 * - ORNGBOT-APP-PLAN BA22: each model an OrngBot owner can pick against OpenRouter (price, reasoning, limits), exiting
 *   with 1 on any mismatch. Runs without a database too (the first part is then skipped)
 * Read-only.
 */
async function main(): Promise<void> {
  const days = Number.parseInt(process.argv[2] ?? '7', 10) || 7;
  let rows: UsageRow[] = [];
  let usageError: string | null = null;
  try {
    rows = await billedUsage(days);
  } catch (error) {
    // The OpenRouter checks need no database, so they still run.
    usageError = error instanceof Error ? error.message : 'unknown error';
  }

  console.log(`Billed vs our estimate, last ${days} days`);
  if (usageError) {
    console.log(`  skipped: no database (${usageError})`);
  } else if (rows.length === 0) {
    console.log('  no calls with a billed cost');
  }
  for (const row of rows) {
    const billed = Number(row.billed);
    const estimated = Number(row.estimated);
    const ratio = estimated > 0 ? billed / estimated : 0;
    const flag = drifted(billed, estimated) ? '  <-- catalog price off' : '';
    console.log(
      `  ${row.model} @ ${row.host ?? '-'}: ${row.calls} calls, billed $${billed.toFixed(4)}, estimated $${estimated.toFixed(4)} (x${ratio.toFixed(2)})${flag}`,
    );
  }

  if (AI_PROVIDER.label !== 'OpenRouter') {
    return;
  }
  console.log('\nCatalog vs OpenRouter (input / output / cached, USD per million tokens)');
  for (const [model, entry] of AI_PROVIDER.catalog) {
    const used = new Set(rows.filter((row) => row.model === model).map((row) => row.host));
    // eslint-disable-next-line no-await-in-loop -- a handful of models, one public request each
    const endpoints = await endpointsFor(model);
    if (endpoints.length === 0) {
      console.log(`  ${model}: no OpenRouter prices`);
      continue;
    }
    const shown = used.size > 0 ? endpoints.filter((e) => used.has(e.provider_name)) : [];
    const inputs = endpoints.map((e) => perMillion(e.pricing.prompt));
    console.log(
      `  ${model}: catalog ${priceText(entry.price)}; hosts charge ${Math.min(...inputs)}–${Math.max(...inputs)} input`,
    );
    for (const endpoint of shown) {
      const host: ModelPrice = {
        input: perMillion(endpoint.pricing.prompt),
        output: perMillion(endpoint.pricing.completion),
        cached: perMillion(endpoint.pricing.input_cache_read),
      };
      const off =
        drifted(host.input, entry.price.input) ||
        drifted(host.output, entry.price.output) ||
        drifted(host.cached, entry.price.cached);
      console.log(
        `    used ${endpoint.provider_name}: ${priceText(host)}${off ? '  <-- catalog price off' : ''}`,
      );
    }
  }

  const mismatches = await checkAssistantModels();
  if (mismatches > 0) {
    process.exitCode = 1;
  }
}

async function billedUsage(days: number): Promise<UsageRow[]> {
  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    return await dataSource.query<UsageRow[]>(
      `SELECT model, host, COUNT(*) AS calls, SUM("billedUsd") AS billed, SUM("estimatedUsd") AS estimated
         FROM ai_usages
        WHERE "createdAt" >= now() - make_interval(days => $1)
          AND "billedUsd" IS NOT NULL AND "estimatedUsd" IS NOT NULL
        GROUP BY 1, 2 ORDER BY billed DESC`,
      [days],
    );
  } finally {
    await dataSource.destroy();
  }
}

/**
 * ORNGBOT-APP-PLAN BA22: every model an OrngBot owner can pick must have a catalog entry that matches OpenRouter
 * exactly: its cheapest standard host's full price, without any promotion (answers are charged OpenRouter's billed
 * cost, so this is only the fallback; opt-in service tiers like `flex` and `priority` are left out, dearer regional
 * hosts are shown as the range, and a promotion is shown as a note), whether it must reason,
 * its context window and output limit. Long-context prices are printed for reference. Returns the mismatches.
 */
async function checkAssistantModels(): Promise<number> {
  console.log('\nOrngBot models vs OpenRouter (input / output / cached, USD per million tokens)');
  const listed = await listedModels();
  let mismatches = 0;
  for (const id of ASSISTANT_MODEL_IDS) {
    const entry: CatalogEntry | undefined = AI_PROVIDER.catalog.find(
      ([prefix]) => prefix === id,
    )?.[1];
    // eslint-disable-next-line no-await-in-loop -- eleven models, one public request each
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
      ? `  all ${ASSISTANT_MODEL_IDS.length} match`
      : `  ${mismatches} of ${ASSISTANT_MODEL_IDS.length} don't match: fix the catalog in ai/providers/openrouter.ts and its dev copy`,
  );
  return mismatches;
}

main().catch((error: unknown) => {
  console.error('Price check failed', error);
  process.exitCode = 1;
});
