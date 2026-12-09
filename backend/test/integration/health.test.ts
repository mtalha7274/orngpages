import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ENTITIES } from '../../src/database/entities';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

describe('bootstrap smoke test', () => {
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
    // Defends against leftover Redis state (e.g. throttle counters) from a previous test file.
    await resetState(dataSource);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('reports liveness', async () => {
    const response = await request(testApp.app.getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', info: {}, error: {}, details: {} });
  });

  it('reports readiness with the real Postgres and Redis containers up', async () => {
    const response = await request(testApp.app.getHttpServer()).get('/api/v1/health/ready');
    expect(response.body.info.database.status).toBe('up');
    expect(response.body.info.redis.status).toBe('up');
  });

  it('factories create related rows that satisfy foreign keys', async () => {
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: user.id });
    const section = await sectionFactory(dataSource)({ projectId: project.id, type: 'hero' });

    expect(section.projectId).toBe(project.id);
  });
});
