import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminQualityService } from '../../src/admin/admin-quality.service';
import { findEvalCases } from '../../src/agent/evals/eval-cases';
import { AiUsageService } from '../../src/ai/ai-usage.service';
import {
  AgentMessageEntity,
  AgentRunEntity,
  AgentSessionEntity,
  ENTITIES,
} from '../../src/database/entities';
import { projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

describe('AdminQualityService (CHAT-BUILDER-PLAN Y1.4)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await resetState(dataSource);
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('reports first-try success, time to first change, speed by host and the runs worth a look', async () => {
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: user.id });
    const runs = dataSource.getRepository(AgentRunEntity);
    const now = Date.now();
    const run = (fields: Partial<AgentRunEntity>) =>
      runs.save(
        runs.create({
          sessionId: uuidv7(),
          projectId: project.id,
          userId: user.id,
          triggerMessageId: uuidv7(),
          promptVersion: 'test',
          status: 'COMPLETED',
          startedAt: new Date(now - 60_000),
          finishedAt: new Date(now - 30_000),
          ...fields,
        }),
      );
    const first = await run({
      lane: 'build',
      outcome: 'done',
      requests: 3,
      costUsd: '0.100000',
      queuedAt: new Date(now - 60_000),
      firstChangeAt: new Date(now - 40_000),
    });
    await run({ lane: 'quick', outcome: 'done', requests: 2, costUsd: '0.010000' });
    await run({ lane: 'quick', outcome: 'partly_done', correctedAt: new Date(), requests: 4 });
    await run({ lane: 'ask', outcome: 'answered', requests: 1 });
    const usage = testApp.app.get(AiUsageService);
    for (const [ms, ttftMs] of [
      [2_000, 500],
      [4_000, 1_500],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      await usage.record({
        userId: user.id,
        projectId: project.id,
        runId: first.id,
        purpose: 'chat',
        model: 'test/build',
        usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 0, costUsd: 0.01 },
        call: { lane: 'build', ms, ttftMs, host: 'Fast Host', billedUsd: 0.008 },
      });
    }

    const report = await testApp.app.get(AdminQualityService).report({});

    expect(report.totals.runs).toBe(4);
    // Three change runs (the question doesn't count); one done first time in quick, one in build.
    expect(report.totals.changeRuns).toBe(3);
    expect(report.totals.firstTryRate).toBeCloseTo(2 / 3);
    expect(report.totals.corrected).toBe(1);
    const build = report.byLane.find((row) => row.key === 'build')!;
    expect(build.firstChangeP50Ms).toBeCloseTo(20_000, -2);
    expect(build.stepP50Ms).toBe(3_000);
    expect(build.costPerDoneUsd).toBeCloseTo(0.1);
    expect(report.firstBuilds).toBe(1);
    expect(report.firstBuildCalls).toBe(3);
    expect(report.hosts).toEqual([
      expect.objectContaining({ host: 'Fast Host', calls: 2, ttftP50Ms: 1_000, billedUsd: 0.016 }),
    ]);
    expect(report.review.map((row) => row.why)).toEqual(['corrected']);
    expect(report.slowest).toHaveLength(4);
    expect(report.priciest[0]!.id).toBe(first.id);
  });

  it("finds the runs worth a test case, with the owner's words anonymized (Y1.5)", async () => {
    await resetState(dataSource);
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: user.id });
    const session = await dataSource
      .getRepository(AgentSessionEntity)
      .save({ id: uuidv7(), projectId: project.id, userId: user.id });
    const messages = dataSource.getRepository(AgentMessageEntity);
    const say = (id: string, text: string, at: number) =>
      messages.save({
        id,
        sessionId: session.id,
        projectId: project.id,
        role: 'user' as const,
        parts: [{ type: 'text', text }],
        createdAt: new Date(at),
      });
    const now = Date.now();
    await say('m1', 'Add privacy and terms pages, email is boss@acme-pools.com', now - 60_000);
    await say('m2', "why didn't you add the pages?", now - 30_000);
    const runs = dataSource.getRepository(AgentRunEntity);
    await runs.save(
      runs.create({
        sessionId: session.id,
        projectId: project.id,
        userId: user.id,
        triggerMessageId: 'm1',
        promptVersion: 'test',
        status: 'COMPLETED',
        lane: 'quick',
        outcome: 'partly_done',
        correctedAt: new Date(),
        requestItems: [{ id: 'r1', title: 'privacy page', lane: 'build', status: 'pending' }],
      }),
    );

    const { review, routing } = await findEvalCases(dataSource, 7);

    expect(review).toEqual([
      expect.objectContaining({
        outcome: 'partly_done',
        corrected: true,
        message: 'Add privacy and terms pages, email is hello@example.com',
        nextMessage: "why didn't you add the pages?",
        requests: [{ title: 'privacy page', lane: 'build', status: 'pending' }],
      }),
    ]);
    expect(routing).toEqual([expect.objectContaining({ lane: 'quick', needsReview: true })]);
  });
});
