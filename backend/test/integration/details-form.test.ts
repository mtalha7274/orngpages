import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ENTITIES, ProjectEntity } from '../../src/database/entities';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** APP-INTENT-PLAN AD10: a details form saves business details with no AI call, checked by type. */
describe('details form (AD10)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let token: string;
  let projectId: string;

  const fields = [
    { key: 'phone', label: 'Phone', type: 'phone' },
    { key: 'email', label: 'Email', type: 'email' },
    { key: 'hours', label: 'Opening hours', type: 'hours' },
    { key: 'pickupNotes', label: 'Pickup notes', type: 'text' },
  ];

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    token = (await signUpVerified(testApp, 'details-owner@example.com')).accessToken;
    const project = await request(testApp.app.getHttpServer())
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Void Tech' })
      .expect(201);
    projectId = project.body.id as string;
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const save = (values: Record<string, unknown>) =>
    request(testApp.app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/details`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Your details', fields, values });

  it('refuses values that are the wrong type, field by field, and saves nothing', async () => {
    const response = await save({ phone: 'call me', email: 'not-an-email' }).expect(400);
    expect(response.body.error.code).toBe('INVALID_DETAILS');
    expect(Object.keys(response.body.error.details.problems as object).toSorted()).toEqual([
      'email',
      'phone',
    ]);
    const project = await dataSource
      .getRepository(ProjectEntity)
      .findOneByOrFail({ id: projectId });
    expect(project.siteSettings.phone).toBeUndefined();
  });

  it('saves business details to the settings and passes the rest back as data', async () => {
    const hours = [{ day: 'mon', open: '09:00', close: '17:00', closed: false }];
    const response = await save({
      phone: '+44 20 7946 0000',
      email: 'hello@voidtech.example',
      hours,
      // A made-up key, joined at runtime so secret scanners (GitHub's push protection) don't take it for a real one.
      pickupNotes: `Ring the bell, ${['sk', 'live', 'abcdefghijklmnopqrstuvwx'].join('_')}`,
    }).expect(200);
    expect(response.body.answer.saved).toEqual(['phone', 'email', 'hours']);
    const notes = (response.body.answer.values as { key: string; value: string }[]).find(
      (value) => value.key === 'pickupNotes',
    );
    // A pasted key never reaches storage or a model.
    expect(notes?.value).not.toContain('sk_live_');
    const project = await dataSource
      .getRepository(ProjectEntity)
      .findOneByOrFail({ id: projectId });
    expect(project.siteSettings).toMatchObject({
      phone: '+44 20 7946 0000',
      email: 'hello@voidtech.example',
      hours,
    });
  });
});
