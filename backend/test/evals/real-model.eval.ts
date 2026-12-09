import { ModelRouter } from '../../src/ai/model-router';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PageUpdatedData } from '@repo/shared/agent';
import type { SectionType } from '@repo/shared';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import { loadScenarios } from '../../src/chat/evals/load-scenarios';
import type { Scenario } from '../../src/chat/evals/scenario.schema';
import { CodeStoreService } from '../../src/code/code-store.service';
import { ENTITIES } from '../../src/database/entities';
import { AgentClient, dataParts, toolNames } from '../agent-client';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from '../integration/reset';
import { createTestApp, type TestApp } from '../test-app';

const PAUSE_MS = Number(process.env.EVAL_PAUSE_MS ?? 4_000);
/** `EVAL_ONLY=id,id`: just these scenarios. `EVAL_MAX_USD`: stop starting new scenarios once the run has been billed
 * this much (the provider's billed cost where it reports one, else our catalog price). */
const ONLY = new Set((process.env.EVAL_ONLY ?? '').split(',').filter(Boolean));
const MAX_USD = Number(process.env.EVAL_MAX_USD ?? Number.POSITIVE_INFINITY);

interface TurnResult {
  message: string;
  tools: string[];
  mutated: boolean;
  problems: string[];
  errors: string[];
}

interface ScenarioResult {
  id: string;
  passed: boolean;
  turns: TurnResult[];
  costUsd: number;
  ms: number;
}

/** The provider rate-limited the run (the owner-facing "trouble thinking" error): worth a retry. */
function rateLimited(result: ScenarioResult): boolean {
  return result.turns.some((turn) =>
    turn.errors.some((error) => error.includes('trouble thinking')),
  );
}

/** A real model phrases and routes things its own way, so a turn is judged on what matters: whether the site
 * changed (or didn't), tools that must never run, and at least one of the expected tools. */
function judge(
  scenarioTurn: Scenario['turns'][number],
  tools: string[],
  mutated: boolean,
  files: ReadonlyMap<string, string>,
): string[] {
  const { assertions } = scenarioTurn;
  const problems: string[] = [];
  const mustChange =
    assertions.realMutation !== undefined
      ? assertions.realMutation
      : assertions.mutation
        ? true
        : assertions.noMutation
          ? false
          : null;
  if (mustChange === true && !mutated) {
    problems.push('expected a change, nothing changed');
  }
  if (mustChange === false && mutated) {
    problems.push('changed the site when it should not have');
  }
  for (const { path, text } of assertions.realFileContains) {
    if (!(files.get(path) ?? '').includes(text)) {
      problems.push(`${path} lost "${text}"`);
    }
  }
  for (const name of assertions.toolsNotCalled) {
    if (tools.includes(name)) {
      problems.push(`called ${name}`);
    }
  }
  const anyOf = assertions.realToolsAnyOf ?? assertions.toolsCalled;
  if (anyOf.length > 0 && !anyOf.some((name) => tools.includes(name))) {
    problems.push(`called none of ${anyOf.join(', ')}`);
  }
  return problems;
}

describe('chat evals against the real model (B9.8.2)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const results: ScenarioResult[] = [];

  beforeAll(async () => {
    testApp = await createTestApp({ realModels: true });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource?.destroy();
    await testApp?.close();
    await closeResetStateConnection();
  });

  it('runs every scenario and writes RESULTS.md', async () => {
    const tokens = testApp.app.get(TokenService);
    const code = testApp.app.get(CodeStoreService);
    const model = testApp.app.get(ModelRouter).route('chat');
    const runScenario = async (scenario: Scenario): Promise<ScenarioResult> => {
      const started = Date.now();
      // AI turns spend credits (PRICING-PLAN): enough for every turn of a scenario.
      const user = await userFactory(dataSource)({ creditsPack: 10_000_000 }); // eslint-disable-line no-await-in-loop
      // A seeded site has been through intake and its first build: the owner's message goes to the lane a real
      // owner's would, not to intake.
      // eslint-disable-next-line no-await-in-loop
      const project = await projectFactory(dataSource)({
        userId: user.id,
        intakeCompletedAt: new Date(),
        firstBuildCompletedAt: new Date(),
      });
      for (const [order, section] of scenario.seed.sections.entries()) {
        // eslint-disable-next-line no-await-in-loop
        await sectionFactory(dataSource)({
          projectId: project.id,
          type: section.type as SectionType,
          order,
        });
      }
      const token = tokens.signAccessToken({ sub: user.id, sid: uuidv7() });
      const client = new AgentClient(testApp.app.getHttpServer(), token, project.id);
      const session = await client.createSession(); // eslint-disable-line no-await-in-loop
      const turns: TurnResult[] = [];
      for (const turn of scenario.turns) {
        // eslint-disable-next-line no-await-in-loop
        const submitted = await client.submit(session.id, turn.userMessage);
        // eslint-disable-next-line no-await-in-loop
        const chunks = await client.readStream(session.id, submitted.runId ?? undefined);
        const tools = toolNames(chunks);
        const mutated = dataParts<PageUpdatedData>(chunks, 'data-page-updated').length > 0;
        // What went wrong along the way, for the report: tool errors and stream errors.
        const errors = chunks.flatMap((chunk) => {
          if (chunk.type === 'error') {
            return [`error: ${chunk.errorText}`];
          }
          const output = (
            chunk as {
              type: string;
              output?: { ok?: boolean; error?: { code?: string; message?: string } };
            }
          ).output;
          return chunk.type === 'tool-output-available' && output?.ok === false
            ? [`${output.error?.code}: ${(output.error?.message ?? '').slice(0, 100)}`]
            : [];
        });
        turns.push({
          message: turn.userMessage,
          tools,
          mutated,
          // eslint-disable-next-line no-await-in-loop
          problems: judge(turn, tools, mutated, await code.readFiles(project.id)),
          errors,
        });
      }
      // eslint-disable-next-line no-await-in-loop
      const [row] = (await dataSource.query(
        `SELECT COALESCE(SUM(COALESCE("billedUsd", "costUsd")), 0)::float AS cost FROM "ai_usages" WHERE "projectId" = $1`,
        [project.id],
      )) as { cost: number }[];
      return {
        id: scenario.id,
        passed: turns.every((turn) => turn.problems.length === 0),
        turns,
        costUsd: row?.cost ?? 0,
        ms: Date.now() - started,
      };
    };

    let spent = 0;
    for (const scenario of loadScenarios().filter((item) => ONLY.size === 0 || ONLY.has(item.id))) {
      if (spent >= MAX_USD) {
        console.log(`stopped: $${spent.toFixed(4)} spent, EVAL_MAX_USD is $${MAX_USD}`);
        break;
      }
      // The provider rate-limits bursts: pace the run, and retry a scenario that hit it.
      let result = await runScenario(scenario); // eslint-disable-line no-await-in-loop
      for (let retry = 0; retry < 2 && rateLimited(result); retry += 1) {
        await new Promise((resolve) => setTimeout(resolve, 30_000)); // eslint-disable-line no-await-in-loop
        result = await runScenario(scenario); // eslint-disable-line no-await-in-loop
      }
      results.push(result);
      spent += result.costUsd;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS)); // eslint-disable-line no-await-in-loop
      console.log(`${results.at(-1)!.passed ? 'pass' : 'FAIL'} ${scenario.id}`);
    }

    const passed = results.filter((result) => result.passed).length;
    const rate = passed / results.length;
    const cost = results.reduce((sum, result) => sum + result.costUsd, 0);
    const rows = results.map(
      (result) =>
        `| ${result.passed ? '✅' : '❌'} | ${result.id} | ${result.turns
          .map((turn) => turn.tools.join(', ') || '(words only)')
          .join(
            ' → ',
          )} | ${[...result.turns.flatMap((turn) => turn.problems), ...result.turns.flatMap((turn) => turn.errors)].join('; ').replaceAll('|', '/') || ''} | $${result.costUsd.toFixed(4)} | ${(result.ms / 1000).toFixed(1)}s |`,
    );
    writeFileSync(
      join(__dirname, '../../src/chat/evals/RESULTS.md'),
      [
        `# Chat eval results (real model)`,
        '',
        `Model \`${model}\` · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · **${passed}/${results.length} passed (${Math.round(rate * 100)}%)** · total cost $${cost.toFixed(4)}`,
        '',
        'Generated by `pnpm --filter @repo/backend eval:chat`. A turn passes when the site changed (or stayed',
        'the same) as expected, no forbidden tool ran, and at least one expected tool ran.',
        '',
        '| | Scenario | Tools used | Problems | Cost | Time |',
        '|---|---|---|---|---|---|',
        ...rows,
        '',
      ].join('\n'),
    );
    expect(rate, 'pass rate (AGENT-PLAN A10: ≥ 90%)').toBeGreaterThanOrEqual(0.9);
  });
});
