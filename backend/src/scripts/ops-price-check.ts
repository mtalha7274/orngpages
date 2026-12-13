import { AI_PROVIDER } from '../ai/providers/active';
import type { ModelPrice } from '../ai/providers/provider';
import { createDataSource } from '../database/data-source';
import { drifted, endpointsFor, perMillion, priceText } from './price-checks';

interface UsageRow {
  model: string;
  host: string | null;
  calls: string;
  billed: string;
  estimated: string;
}

/**
 * `pnpm ops:price-check [days]` (PRICING-UPDATED-PLAN Z12.8): is the model catalog still right? Credits and caps use
 * what the provider billed; the catalog is only the fallback, but a stale one hides a cost jump. Prints, for the last
 * N days (default 7):
 * - per model and host, what was billed against our estimate (flagged when more than 10% apart)
 * - per catalog model, the catalog price against OpenRouter's price at each host that served it (no key needed)
 * Runs without a database too (the first part is then skipped). An edition with a model picker checks those models
 * with `checkModelPrices` (`price-checks.ts`).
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

main().catch((error: unknown) => {
  console.error('Price check failed', error);
  process.exitCode = 1;
});
