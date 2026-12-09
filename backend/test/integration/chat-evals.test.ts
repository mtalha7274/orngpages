import type { PageUpdatedData, StepData } from '@repo/shared/agent';
import type { SectionType } from '@repo/shared';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { describe, expect, it, afterAll, afterEach, beforeAll } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { loadScenarios } from '../../src/chat/evals/load-scenarios';
import type { Scenario } from '../../src/chat/evals/scenario.schema';
import { ENTITIES } from '../../src/database/entities';
import { QUEUE_NAMES } from '../../src/queue/queue-names';
import { AgentClient, dataParts, toolNames, waitFor } from '../agent-client';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** Replaces every `$name` string (recursively) with `vars[name]`, e.g. `$hero` -> a seeded section's real
 * id, `$lastChangeSetId` -> the previous turn's mutation. Leaves anything without a matching var untouched. */
function resolveVars(value: unknown, vars: Record<string, string>): unknown {
  if (typeof value === 'string') {
    return value.startsWith('$') ? (vars[value.slice(1)] ?? value) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveVars(item, vars));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, resolveVars(nested, vars)]),
    );
  }
  return value;
}

/**
 * B9.8.4 / AGENT-PLAN A10.1: runs the scenario catalogue in "orchestration mode" — scripted `FakeModelFactory`
 * responses instead of a real model call, through the full agent harness (submit → worker run → event log →
 * stream) — to verify the plumbing (guardrail enforcement, event ordering,
 * persistence) on every PR. Real-model quality runs separately (`pnpm eval:chat`, B9.8.2) with a real
 * `AI_API_KEY`; both modes read the same scenario files.
 */
describe('chat evals — orchestration mode (B9.8.4)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let tokens: TokenService;
  let code: CodeStoreService;

  const plannerSetting = process.env.AI_PLANNER;

  beforeAll(async () => {
    // The scenarios script the agent's calls, not the planner's. A seeded project has no AI-made version yet, so it
    // reads as never built and gets the first-build planner (BUILD-DEPTH-PLAN BD1), which ate each scenario's first
    // scripted reply (7 build-lane scenarios failed with no tool called).
    process.env.AI_PLANNER = 'false';
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    tokens = testApp.app.get(TokenService);
    code = testApp.app.get(CodeStoreService);
  });

  afterEach(async () => {
    // A run's last writes (charging, the session title) can still be going when its stream ends: emptying the tables
    // under them deadlocked now and then (2026-10-23), so the agent queue drains first, as in agent.test.ts.
    const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.agent));
    await waitFor(
      async () => (await queue.getActiveCount()) === 0 && (await queue.getWaitingCount()) === 0,
    );
    testApp.llm.clear();
    testApp.models.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (plannerSetting === undefined) {
      delete process.env.AI_PLANNER;
    } else {
      process.env.AI_PLANNER = plannerSetting;
    }
  });

  async function runScenario(scenario: Scenario): Promise<void> {
    // AI turns spend credits (PRICING-PLAN); enough for every turn in the test.
    const user = await userFactory(dataSource)({ creditsPack: 10_000_000 });
    // A built site: without intakeCompletedAt the first message starts a new project, and without firstBuildCompletedAt
    // every edit finishes the first build (LAUNCH-FIXES-PLAN L2.1).
    const project = await projectFactory(dataSource)({
      userId: user.id,
      intakeCompletedAt: new Date(),
      firstBuildCompletedAt: new Date(),
    });
    const accessToken = tokens.signAccessToken({ sub: user.id, sid: uuidv7() });
    const client = new AgentClient(testApp.app.getHttpServer(), accessToken, project.id);
    const session = await client.createSession();

    const vars: Record<string, string> = {};
    for (const [index, section] of scenario.seed.sections.entries()) {
      // eslint-disable-next-line no-await-in-loop -- each section's `order` must match its seed index
      const row = await sectionFactory(dataSource)({
        projectId: project.id,
        type: section.type as SectionType,
        order: index,
      });
      vars[section.type] ??= row.id;
    }
    for (const turn of scenario.turns) {
      for (const scripted of turn.scripted) {
        if (scripted.kind === 'text') {
          testApp.models.enqueueText(scripted.text);
        } else {
          testApp.models.enqueueToolCalls(
            scripted.calls.map((call, index) => ({
              id: `call-${index}-${uuidv7()}`,
              name: call.name,
              arguments: resolveVars(call.arguments, vars) as Record<string, unknown>,
            })),
          );
        }
      }

      // eslint-disable-next-line no-await-in-loop -- each scenario turn depends on the previous one's state
      const submitted = await client.submit(session.id, turn.userMessage);
      expect(submitted.disposition).toBe('started');
      // eslint-disable-next-line no-await-in-loop
      const chunks = await client.readStream(session.id, submitted.runId ?? undefined);
      const calledNames = toolNames(chunks);

      for (const name of turn.assertions.toolsCalled) {
        expect(calledNames, `expected ${name} to be called`).toContain(name);
      }
      for (const name of turn.assertions.toolsNotCalled) {
        expect(calledNames, `expected ${name} not to be called`).not.toContain(name);
      }
      const updated = dataParts<PageUpdatedData>(chunks, 'data-page-updated')[0];
      // Each scenario declares only the assertions relevant to it (not every scenario cares about
      // mutation/options), so whether these run at all is intentionally scenario-dependent.
      if (turn.assertions.noMutation) {
        // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
        expect(updated, 'expected no page update').toBeUndefined();
      }
      if (turn.assertions.optionsCount) {
        const [min, max] = turn.assertions.optionsCount;
        const presented = dataParts<{ options: unknown[] }>(chunks, 'data-options')[0];
        // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
        expect(presented, 'expected options to be presented').toBeDefined();
        const count = presented?.options.length ?? 0;
        // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
        expect(count).toBeGreaterThanOrEqual(min);
        // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
        expect(count).toBeLessThanOrEqual(max);
      }
      if (turn.assertions.mutation) {
        // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
        expect(updated, 'expected a saved change').toBeDefined();
      }
      const toolByCall = new Map(
        chunks.flatMap((chunk) =>
          chunk.type === 'tool-input-available'
            ? [[chunk.toolCallId, chunk.toolName] as const]
            : [],
        ),
      );
      const failed = dataParts<StepData>(chunks, 'data-step')
        .filter((step) => step.status === 'failed')
        .map((step) => toolByCall.get(step.toolCallId));
      for (const name of turn.assertions.toolsFailed) {
        // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
        expect(failed, `expected ${name} to fail`).toContain(name);
      }
      const checks = [...turn.assertions.fileContains, ...turn.assertions.fileNotContains];
      if (checks.length > 0) {
        // eslint-disable-next-line no-await-in-loop -- read once per turn, after the run
        const files = await code.readFiles(project.id);
        for (const { path, text } of turn.assertions.fileContains) {
          // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
          expect(files.get(path), `${path} should contain ${text}`).toContain(text);
        }
        for (const { path, text } of turn.assertions.fileNotContains) {
          // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
          expect(files.get(path) ?? '', `${path} should not contain ${text}`).not.toContain(text);
        }
      }
      if (turn.assertions.promptContains.length > 0) {
        const prompts = JSON.stringify(testApp.models.prompts);
        for (const text of turn.assertions.promptContains) {
          // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
          expect(prompts, `the model should have seen ${text}`).toContain(text);
        }
      }
      if (turn.assertions.lastPromptContains.length > 0) {
        const last = JSON.stringify(testApp.models.prompts.at(-1));
        for (const text of turn.assertions.lastPromptContains) {
          // eslint-disable-next-line vitest/no-conditional-expect -- see comment above
          expect(last, `the last model call should have seen ${text}`).toContain(text);
        }
      }
      if (updated) {
        vars.lastChangeSetId = updated.changeSetId;
      }
    }
  }

  for (const scenario of loadScenarios()) {
    // eslint-disable-next-line vitest/expect-expect -- assertions live inside runScenario, driven by each scenario's own declared checks
    it(`${scenario.id}: ${scenario.description}`, () => runScenario(scenario));
  }
});
