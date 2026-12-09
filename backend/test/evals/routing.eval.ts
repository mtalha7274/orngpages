import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRoutingSet, type RoutingCase } from '../../src/agent/evals/routing-set';
import { laneByRules, type RequestKind, rulesOrRouter } from '../../src/agent/runner/lanes';
import { callRouter } from '../../src/agent/runner/router-call';
import { ModelRouter } from '../../src/ai/model-router';
import { ModelFactory } from '../../src/ai/model.factory';
import { AppConfigService } from '../../src/config/app-config.service';

// Same files and order as the apps: backend/.env.<env> wins over the shared root .env.<env>.
const APP_ENV = process.env.APP_ENV ?? 'dev';
for (const file of [
  join(__dirname, '../..', `.env.${APP_ENV}`),
  join(__dirname, '../../..', `.env.${APP_ENV}`),
]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

/** Router calls at once: enough to finish in under a minute, few enough not to be rate-limited. */
const CONCURRENCY = 4;

interface Result {
  case: RoutingCase;
  /** The request kind (change, design work or question): a question runs in the chat lane but is billed apart. */
  lane: RequestKind;
  by: 'rules' | 'router' | 'fallback';
  requests: number;
  ms: number;
}

const right = (result: Result) => result.lane === result.case.lane;
const share = (part: Result[], of: Result[]) =>
  of.length === 0
    ? '-'
    : `${Math.round((part.length / of.length) * 100)}% (${part.length}/${of.length})`;

/**
 * CHAT-BUILDER-PLAN Y1.6: every message in the routing set through the same decision the runner makes (the word
 * rules when they're sure, else the router), with the real utility model. Writes ROUTING-RESULTS.md next to the set.
 */
describe('routing set against the real router (Y1.6)', () => {
  it('routes the labelled messages and writes ROUTING-RESULTS.md', async () => {
    const config = new AppConfigService(process.env);
    const models = new ModelFactory(config, new ModelRouter(config));
    const cases = loadRoutingSet();
    let costUsd = 0;
    let billedUsd = 0;
    let model = '';

    const routeOne = async (item: RoutingCase): Promise<Result> => {
      const input = { text: item.text, pointed: Boolean(item.pointed) };
      const decision = rulesOrRouter(input);
      if (decision !== 'router') {
        return { case: item, lane: decision, by: 'rules', requests: 1, ms: 0 };
      }
      const started = Date.now();
      try {
        const answer = await callRouter(models, item.text);
        costUsd += answer.usage.costUsd;
        billedUsd += answer.billedUsd ?? 0;
        model = answer.modelId;
        if (answer.routed) {
          return {
            case: item,
            lane: answer.routed.lane,
            by: 'router',
            requests: Math.max(answer.routed.requests.length, 1),
            ms: Date.now() - started,
          };
        }
      } catch (error) {
        console.warn(`router failed: ${String(error)}`);
      }
      // As the runner: the rules' lane, else by length.
      const fallback =
        laneByRules(input) ?? (item.text.split(/\s+/).length > 25 ? 'build' : 'quick');
      return { case: item, lane: fallback, by: 'fallback', requests: 1, ms: Date.now() - started };
    };

    const results: Result[] = [];
    for (let index = 0; index < cases.length; index += CONCURRENCY) {
      // eslint-disable-next-line no-await-in-loop -- a few router calls at a time, not all at once
      results.push(...(await Promise.all(cases.slice(index, index + CONCURRENCY).map(routeOne))));
    }

    const routed = results.filter((result) => result.by === 'router');
    const multi = routed.filter((result) => result.case.requests > 1);
    const split = routed.filter((result) => result.requests === result.case.requests);
    const groups: [string, Result[]][] = [
      ['all', results],
      ['decided by the word rules', results.filter((result) => result.by === 'rules')],
      ['decided by the router', routed],
      ['router failed (fallback)', results.filter((result) => result.by === 'fallback')],
      ['several requests in one message', results.filter((result) => result.case.requests > 1)],
      ['other languages', results.filter((result) => result.case.lang)],
      ...(['quick', 'build', 'ask'] as const).map((lane): [string, Result[]] => [
        `labelled ${lane}`,
        results.filter((result) => result.case.lane === lane),
      ]),
    ];
    const latencies = routed.map((result) => result.ms).toSorted((a, b) => a - b);
    const p = (fraction: number) =>
      latencies.length === 0
        ? '-'
        : `${(latencies[Math.floor((latencies.length - 1) * fraction)]! / 1000).toFixed(1)}s`;
    const wrong = results.filter((result) => !right(result));
    const report = `# Routing eval results (real router)

Router model \`${model || '(none called)'}\` · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · **lane right ${share(results.filter(right), results)}** · cost $${costUsd.toFixed(4)} at catalog prices, $${billedUsd.toFixed(4)} billed

Generated by \`pnpm --filter @repo/backend ai:route-eval\` over [routing-set.json](routing-set.json) (CHAT-BUILDER-PLAN
Y1.6). Each message goes through the runner's own decision: the word rules when they're sure, else the router.

| Group | Lane right |
| --- | --- |
${groups.map(([name, group]) => `| ${name} | ${share(group.filter(right), group)} |`).join('\n')}

- **Split right** (the router found as many requests as the label): ${share(split, routed)} of routed messages;
  ${share(
    multi.filter((result) => result.requests === result.case.requests),
    multi,
  )} of routed messages with several requests.
- **Router time:** p50 ${p(0.5)}, p90 ${p(0.9)}.

## Wrong lane

| Got | Want | By | Message |
| --- | --- | --- | --- |
${wrong.map((result) => `| ${result.lane} | ${result.case.lane} | ${result.by} | ${result.case.text.replaceAll('|', '\\|')} |`).join('\n') || '| - | - | - | none |'}

## Split differently

| Requests found | Labelled | Message |
| --- | --- | --- |
${
  routed
    .filter((result) => result.requests !== result.case.requests)
    .map(
      (result) =>
        `| ${result.requests} | ${result.case.requests} | ${result.case.text.replaceAll('|', '\\|')} |`,
    )
    .join('\n') || '| - | - | none |'
}
`;
    writeFileSync(join(__dirname, '../../src/agent/evals/ROUTING-RESULTS.md'), report);
    console.log(report);
    expect(results).toHaveLength(cases.length);
  });
});
