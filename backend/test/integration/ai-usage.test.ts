import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiUsageService } from '../../src/ai/ai-usage.service';
import { ENTITIES } from '../../src/database/entities';
import { userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

describe('AiUsageService', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let usage: AiUsageService;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    usage = testApp.app.get(AiUsageService);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('records usage and sums cost for the day (B7.3.1)', async () => {
    const user = await userFactory(dataSource)();
    await usage.record({
      userId: user.id,
      purpose: 'chat',
      model: 'test/chat-model',
      usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 10, costUsd: 0.012 },
    });
    await usage.record({
      userId: user.id,
      purpose: 'chat',
      model: 'test/chat-model',
      usage: { inputTokens: 200, outputTokens: 80, cachedTokens: 0, costUsd: 0.03 },
    });

    const total = await usage.totalCostToday(user.id);
    expect(total).toBeCloseTo(0.042);
  });

  it('keeps spend scoped per user', async () => {
    const [userA, userB] = await Promise.all([
      userFactory(dataSource)(),
      userFactory(dataSource)(),
    ]);
    await usage.record({
      userId: userA.id,
      purpose: 'chat',
      model: 'm',
      usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 5 },
    });
    await usage.record({
      userId: userB.id,
      purpose: 'chat',
      model: 'm',
      usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 0.01 },
    });

    expect(await usage.totalCostToday(userB.id)).toBeCloseTo(0.01);
  });

  it('dailyReport aggregates total cost and ranks the top spenders', async () => {
    const [big, small] = await Promise.all([userFactory(dataSource)(), userFactory(dataSource)()]);
    await usage.record({
      userId: big.id,
      purpose: 'chat',
      model: 'm',
      usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 1.5 },
    });
    await usage.record({
      userId: small.id,
      purpose: 'utility',
      model: 'm',
      usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 0.25 },
    });

    const report = await usage.dailyReport();
    expect(report.activeUsers).toBe(2);
    expect(report.totalCostUsd).toBeCloseTo(1.75);
    expect(report.topSpenders[0]).toMatchObject({ userId: big.id });
    expect(report.topSpenders[0]!.costUsd).toBeCloseTo(1.5);
  });
});
